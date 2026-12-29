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
import { unwrap } from "solid-js/store";
import { api, errText, type AtlasAction } from "../../api/client";
import { currentLang } from "../../i18n";
import { canRead } from "../../library";
import { settingsStore } from "../../stores/settings";
import { taskStore } from "../../stores/tasks";
import { toast } from "../../stores/toastStore";
import type { MenuEntry } from "../../ui/menu";
import { createPolled } from "../polled";
import Blank, { type Blankness } from "./Blank";
import Desk from "./Desk";
import { agentName, s } from "./strings";
import { survey } from "./survey";
import "./atlas.css";

export default function AtlasPage() {
    const zh = currentLang() === "zh";
    const state = createPolled(
        api.atlas,
        ({ job }) => job.status === "running",
    );
    void state.refresh();
    void taskStore.ensureFresh();

    const job = () => state.data()?.job;
    const [asking, setAsking] = createSignal(false);
    const running = () => asking() || job()?.status === "running";
    /** 数据换了版本才重画；作业进度的变化不算 */
    const drawn = createMemo(() => {
        const atlas = state.data()?.atlas;
        if (!atlas) return undefined;
        const { built_at } = atlas;
        const found = untrack(() => survey(unwrap(atlas), zh));
        return found.chart.papers.length
            ? { built: built_at, ...found }
            : undefined;
    });
    createEffect(
        on(
            () => job()?.error,
            (error) => error && drawn() && toast.err(error),
        ),
    );

    const [refused, setRefused] = createSignal("");
    const act = async (action: AtlasAction["action"]) => {
        setAsking(true);
        setRefused("");
        try {
            state.accept(await api.editAtlas({ action }));
        } catch (cause) {
            if (drawn()) toast.err(errText(cause));
            else setRefused(errText(cause));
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

    // 有论文却还没有图，就自己请求一次；又译好了新的论文，再请求一次
    const readable = createMemo(
        () => taskStore.state.tasks.filter(canRead).length,
    );
    const [asked, setAsked] = createSignal(0);
    const due = () =>
        !!state.data() &&
        !drawn() &&
        job()?.status === "idle" &&
        readable() !== asked();
    createEffect(() => {
        if (!due()) return;
        setAsked(readable());
        if (untrack(readable)) void act("refresh");
    });

    /** 接口没有答复；画图本身出错时原因在作业里 */
    const cut = () => state.error() || refused();
    const why = (): Blankness => {
        if (running() || state.loading() || due() || !taskStore.state.loaded)
            return "drawing";
        if (cut() || job()?.error || readable()) return "failed";
        return taskStore.activeCount() ? "soon" : "bare";
    };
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
            {({ chart, home, coast, built }) => (
                <Desk
                    chart={chart}
                    home={home}
                    coast={coast}
                    built={built}
                    working={running() ? job()?.stage || s.working : ""}
                    jobs={jobs}
                />
            )}
        </Show>
    );
}
