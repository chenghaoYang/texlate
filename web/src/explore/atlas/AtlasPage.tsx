// 星图页：读取数据，决定显示地图还是说明为什么还没有地图。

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
import { navigate } from "../../router";
import { settingsStore } from "../../stores/settings";
import { taskStore } from "../../stores/tasks";
import { toast } from "../../stores/toastStore";
import type { MenuEntry } from "../../ui/menu";
import { Empty } from "../../ui/controls";
import { createPolled } from "../polled";
import Desk from "./Desk";
import Shoal from "./Shoal";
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
    const running = () => job()?.status === "running";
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
    const working = () => {
        const now = job();
        return now?.status === "running" ? now.stage || s.working : "";
    };
    createEffect(
        on(
            () => job()?.error,
            (error) => error && drawn() && toast.err(error),
        ),
    );

    const act = async (action: AtlasAction["action"]) => {
        try {
            state.accept(await api.editAtlas({ action }));
        } catch (cause) {
            toast.err(errText(cause));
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

    // 很快读完时不闪提示
    const [slow, setSlow] = createSignal(false);
    const wait = setTimeout(() => setSlow(true), 200);
    onCleanup(() => clearTimeout(wait));

    const Blank = () => {
        const failed = () => state.error() || job()?.error;
        const bare = () =>
            taskStore.state.loaded && !taskStore.state.tasks.length;
        return (
            <main class="page atlas is-blank">
                <header class="atlas-head" data-window-drag />
                <Show when={state.data() || state.error() || slow()}>
                    <Show
                        when={!running() && (state.data() || state.error())}
                        fallback={
                            <Empty
                                title={working() || s.loading}
                                art={<Shoal />}
                            >
                                <Show when={running() && job()?.progress}>
                                    {(progress) => (
                                        <progress value={progress()} />
                                    )}
                                </Show>
                            </Empty>
                        }
                    >
                        <Show
                            when={!failed()}
                            fallback={
                                <Empty
                                    title={s.failed}
                                    text={failed()}
                                    art={<Shoal />}
                                >
                                    <button
                                        type="button"
                                        class="btn-primary"
                                        onClick={() =>
                                            void (state.error()
                                                ? state.refresh()
                                                : act("refresh"))
                                        }
                                    >
                                        {s.retry}
                                    </button>
                                </Empty>
                            }
                        >
                            <Empty
                                title={s.none}
                                text={s.noneText}
                                art={<Shoal />}
                            >
                                <Show
                                    when={!bare()}
                                    fallback={
                                        <button
                                            type="button"
                                            class="btn-primary"
                                            onClick={() =>
                                                navigate({ page: "home" })
                                            }
                                        >
                                            {s.addFirst}
                                        </button>
                                    }
                                >
                                    <button
                                        type="button"
                                        class="btn-primary"
                                        onClick={() => void act("refresh")}
                                    >
                                        {s.drawIt}
                                    </button>
                                </Show>
                            </Empty>
                        </Show>
                    </Show>
                </Show>
            </main>
        );
    };

    return (
        <Show when={drawn()} keyed fallback={<Blank />}>
            {({ chart, home, coast, built }) => (
                <Desk
                    chart={chart}
                    home={home}
                    coast={coast}
                    built={built}
                    working={working()}
                    jobs={jobs}
                />
            )}
        </Show>
    );
}
