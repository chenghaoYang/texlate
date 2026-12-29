// App —— 路由分发与全局件的挂载处。骨架在 shell/Frame；路由的唯一来源是 router.ts。
// 阅读器带着 pdf.js 与公式排版，体积大，按路由懒加载，并在有任务进行时提前取好。

import {
    createEffect,
    createRenderEffect,
    ErrorBoundary,
    lazy,
    Match,
    onCleanup,
    onMount,
    Suspense,
    Switch,
} from "solid-js";
import Home from "./pages/Home";
import Tasks from "./pages/Tasks";
import ErrorFallback from "./components/ErrorFallback";
import ToastHost from "./components/ToastHost";
import PeekHost from "./paper/PeekHost";
import Frame from "./shell/Frame";
import { bindWindow } from "./shell/window";
import { MenuHost } from "./ui/menu";
import { bindCommandKeys, provideCommands } from "./ui/commands";
import { canRedo, canUndo, redo, undo } from "./stores/undo";
import { pick } from "./i18n/pick";
import { route } from "./router";
import { applyInterfaceTheme, watchAppearance } from "./theme/preferences";
import { taskStore } from "./stores/tasks";
import { t } from "./i18n";

const Reader = lazy(() => import("./pages/Reader"));
const Today = lazy(() => import("./explore/today/TodayPage"));
const Atlas = lazy(() => import("./explore/atlas/AtlasPage"));
const Ask = lazy(() => import("./explore/ask/AskPage"));
const Charts = lazy(() => import("./pages/Discover"));
const Settings = lazy(() => import("./pages/Settings"));

const s = pick({ undo: "撤销", redo: "重做" }, { undo: "Undo", redo: "Redo" });

let readerPrefetched = false;

/** 提前取阅读器代码；重复调用只取一次，失败后可以再取 */
export function prefetchReader(): void {
    if (readerPrefetched) return;
    readerPrefetched = true;
    void import("./pages/Reader").catch(() => {
        readerPrefetched = false;
    });
}

export default function App() {
    const root = document.documentElement;
    createRenderEffect(() => applyInterfaceTheme(root));
    onMount(() => onCleanup(watchAppearance()));
    bindWindow(root);
    bindCommandKeys();
    provideCommands(() => ({
        commands: [
            {
                id: "undo",
                label: s.undo,
                keys: "⌘Z",
                menu: "edit",
                disabled: !canUndo(),
                run: undo,
            },
            {
                id: "redo",
                label: s.redo,
                keys: "⇧⌘Z",
                menu: "edit",
                disabled: !canRedo(),
                run: redo,
            },
        ],
    }));

    // 侧栏进度、论文库与翻译页共用一份任务列表
    onMount(() => void taskStore.ensureFresh());

    createEffect(() => {
        if (readerPrefetched || taskStore.activeCount() <= 0) return;
        if (typeof window.requestIdleCallback === "function") {
            const id = window.requestIdleCallback(prefetchReader);
            onCleanup(() => window.cancelIdleCallback?.(id));
        } else {
            const id = window.setTimeout(prefetchReader, 1500);
            onCleanup(() => window.clearTimeout(id));
        }
    });

    const homeArxivId = () => {
        const r = route();
        return r.page === "home" ? r.arxivId : undefined;
    };
    return (
        <>
            <Frame>
                <ErrorBoundary
                    fallback={(err, reset) => (
                        <ErrorFallback err={err} reset={reset} />
                    )}
                >
                    <Suspense
                        fallback={
                            <div class="route-loading">
                                <span class="spinner" />
                                <span class="muted">{t.reader.loading}</span>
                            </div>
                        }
                    >
                        <Switch>
                            {/* keyed：换一篇论文时整棵重建，不留上一篇的状态 */}
                            <Match
                                when={
                                    route().page === "reader" &&
                                    (route() as { taskId: string }).taskId
                                }
                                keyed
                            >
                                {(taskId) => <Reader taskId={taskId} />}
                            </Match>
                            <Match when={route().page === "tasks"}>
                                <Tasks />
                            </Match>
                            <Match when={route().page === "discover"}>
                                <Today />
                            </Match>
                            <Match when={route().page === "atlas"}>
                                <Atlas />
                            </Match>
                            <Match when={route().page === "ask"}>
                                <Ask />
                            </Match>
                            <Match when={route().page === "charts"}>
                                <Charts />
                            </Match>
                            <Match when={route().page === "settings"}>
                                <Settings />
                            </Match>
                            <Match when={true}>
                                <Home arxivId={homeArxivId()} />
                            </Match>
                        </Switch>
                    </Suspense>
                </ErrorBoundary>
            </Frame>
            <ToastHost />
            <PeekHost />
            <MenuHost />
        </>
    );
}
