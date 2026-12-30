// 星图页：读取数据，该算时自己去算，决定显示地图还是说明为什么还没有地图。

import {
    createEffect,
    createMemo,
    createSignal,
    on,
    onCleanup,
    Show,
    untrack,
} from "solid-js";
import {
    api,
    ApiError,
    type AtlasAction,
    type AtlasState,
} from "../../api/client";
import { reachable } from "../../api/reach";
import { currentLang } from "../../i18n";
import { canRead } from "../../library";
import { keepShelfFresh, shelf } from "../../library/shelf";
import { sh } from "../../shell/strings";
import { settingsStore } from "../../stores/settings";
import { taskStore } from "../../stores/tasks";
import { toast } from "../../stores/toastStore";
import type { MenuEntry } from "../../ui/menu";
import { createPolled, keepTrying } from "../polled";
import Blank, { type Blankness } from "./Blank";
import Desk, { type Held } from "./Desk";
import { agentName, s } from "./strings";
import { survey, type Survey } from "./survey";
import "./atlas.css";

/** 改完分组多久后去取新图，毫秒；写入在这之前已经落定 */
const SETTLE = 500;
/** 一帧里最多花这么久把数据整理成图，毫秒；几百篇时分几帧做完，画面不停顿 */
const SHARE = 8;

/** 图有两三兆，逐项放进 store 太慢，那里只记是哪一版；还没有图时是 0 */
const slim = ({ atlas, job }: AtlasState) => ({
    job,
    version: atlas?.built_at ?? 0,
    atlas: () => atlas,
});

/** 服务答复了原因就照着说；没有答复时浏览器给的是一句英文，换成自己的话 */
const reason = (cause: unknown): string =>
    cause instanceof ApiError ? cause.detail : sh.broken.offline;
const read = async () => {
    try {
        return slim(await api.atlas());
    } catch (cause) {
        throw new Error(reason(cause), { cause });
    }
};

/** 最近画好的一张。离开再回来时马上就有，读到的还是这一版就不用重算 */
let latest: { version: number; survey: Survey } | undefined;
/** 上一次提示过的画图错误。作业会一直记着它，离开再回来时不重复说 */
let told = "";

export default function AtlasPage() {
    const state = createPolled(read, ({ job }) => job.status === "running");
    void state.refresh();
    void taskStore.ensureFresh();
    keepShelfFresh();

    const job = () => state.data()?.job;
    const [asking, setAsking] = createSignal(false);
    const running = () => asking() || job()?.status === "running";

    const [ready, setReady] = createSignal(latest);
    /** 该画哪一版；还没读到时先当作没有变 */
    const version = createMemo(
        () => state.data()?.version ?? ready()?.version ?? 0,
    );
    /** 换了版本才重画；作业进度的变化不算。画好以前先看着旧的 */
    createEffect(
        on(version, (version) => {
            if (!version) setReady((latest = undefined));
            if (!version || version === ready()?.version) return;
            const atlas = state.data()!.atlas()!;
            const work = survey(atlas, currentLang() === "zh");
            let frame = 0;
            const carryOn = () => {
                const start = performance.now();
                let step = work.next();
                while (!step.done && performance.now() - start < SHARE)
                    step = work.next();
                if (!step.done) frame = requestAnimationFrame(carryOn);
                else setReady((latest = { version, survey: step.value }));
            };
            carryOn();
            onCleanup(() => cancelAnimationFrame(frame));
        }),
    );
    const arranging = () => version() > 0 && version() !== ready()?.version;
    const drawn = createMemo(() => {
        const found = version() ? ready()?.survey : undefined;
        return found?.chart.papers.length ? found : undefined;
    });
    keepTrying({ ...state, data: drawn });

    let held: Held | undefined;
    createEffect(
        on(
            () => job()?.error,
            (error) => {
                if (error === undefined) return;
                if (error && error !== told && version()) toast.err(error);
                told = error;
            },
        ),
    );

    const [refused, setRefused] = createSignal("");
    const act = async (action: AtlasAction["action"]) => {
        setAsking(true);
        setRefused("");
        try {
            state.accept(slim(await api.editAtlas({ action })));
        } catch (cause) {
            if (drawn()) toast.err(reason(cause));
            else setRefused(reason(cause));
        } finally {
            setAsking(false);
        }
    };
    const jobs = (): MenuEntry[] => [
        {
            label: s.refresh,
            icon: "sync",
            disabled: running(),
            run: () => void act("refresh"),
        },
        {
            label: s.annotate(
                agentName(settingsStore.settings()?.explore_agent ?? "claude"),
            ),
            icon: "sparkle",
            disabled: running(),
            run: () => void act("annotate"),
        },
    ];

    const readable = createMemo(() => taskStore.state.tasks.filter(canRead));
    /** 图照着什么画的：分组，以及能读的论文各在哪一组 */
    const basis = createMemo(() =>
        shelf.loaded && taskStore.state.loaded
            ? JSON.stringify([
                  shelf.groups.map(({ id, name, hue }) => [id, name, hue]),
                  readable().map(({ task_id, published_rev }) => [
                      task_id,
                      published_rev,
                      shelf.papers[task_id]?.group_id,
                  ]),
              ])
            : "",
    );
    // 换了分组、译好了新论文，就取一张新的；读取时后端发现有变化会自己重画
    createEffect(
        on(basis, (now, before) => {
            if (!before || now === before) return;
            const wait = setTimeout(() => void state.refresh(), SETTLE);
            onCleanup(() => clearTimeout(wait));
        }),
    );

    // 有论文却还没有图，就自己请求一次；又译好了新的论文，再请求一次
    const [asked, setAsked] = createSignal(0);
    const due = () =>
        !!state.data() &&
        !arranging() &&
        !drawn() &&
        job()?.status === "idle" &&
        readable().length !== asked();
    createEffect(() => {
        if (!due()) return;
        setAsked(readable().length);
        if (untrack(readable).length) void act("refresh");
    });

    /** 接口没有答复；画图本身出错时原因在作业里 */
    const cut = () => state.error() || refused();
    // 服务断开过又连上了，不用人去点
    createEffect(
        on(
            reachable,
            (up) => {
                if (up && state.error()) void state.refresh();
            },
            { defer: true },
        ),
    );
    const why = createMemo((): Blankness => {
        if (
            running() ||
            state.loading() ||
            arranging() ||
            due() ||
            !taskStore.state.loaded
        )
            return "drawing";
        if (cut() || job()?.error || readable().length) return "failed";
        return taskStore.activeCount() ? "soon" : "bare";
    });
    const failed = () => why() === "failed";
    // 很快读完时不闪提示
    const [slow, setSlow] = createSignal(false);
    const wait = setTimeout(() => setSlow(true), 200);
    onCleanup(() => clearTimeout(wait));

    return (
        <Show
            when={drawn()}
            keyed
            fallback={
                <main
                    class="page atlas is-blank"
                    aria-busy={why() === "drawing"}
                >
                    <header class="atlas-head" data-window-drag />
                    <Show when={slow() || why() !== "drawing"}>
                        <Blank
                            why={why()}
                            title={
                                failed() && !cut() ? job()?.error : undefined
                            }
                            text={
                                failed()
                                    ? cut()
                                    : job()?.progress
                                      ? job()?.stage
                                      : undefined
                            }
                            progress={job()?.progress}
                            onRetry={() =>
                                void (state.error()
                                    ? state.refresh()
                                    : act("refresh"))
                            }
                        />
                    </Show>
                </main>
            }
        >
            {(survey) => (
                <Desk
                    survey={survey}
                    working={running() ? job()?.stage || s.working : ""}
                    jobs={jobs}
                    held={held}
                    hold={(now) => (held = now)}
                />
            )}
        </Show>
    );
}
