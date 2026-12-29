// App —— 全站外壳与路由分发：#/  #/tasks  #/discover  #/atlas  #/ask  #/charts
// #/reader/:id  #/settings。
// 路由单一事实源位于 router.ts；Reader 是重页（pdfjs+katex+marked ~1MB），按路由懒加载
// 并在首屏空闲时预取。.topnav 仅在阅读器 Toolbar 挂载（immersive()=true）时隐藏。

import {
    createEffect,
    createSignal,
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
import MacNavigation from "./components/MacNavigation";
import ToastHost from "./components/ToastHost";
import PeekHost from "./paper/PeekHost";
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

/** 按需幂等预取 Reader 懒加载块（避免首页无活跃任务时冷启动白下重包） */
export function prefetchReader(): void {
    if (readerPrefetched) return;
    readerPrefetched = true;
    void import("./pages/Reader").catch(() => {
        readerPrefetched = false;
    });
}

export default function App() {
    createRenderEffect(() => applyInterfaceTheme(document.documentElement));
    onMount(() => onCleanup(watchAppearance()));
    bindCommandKeys();
    provideCommands(() => ({
        commands: [
            {
                id: "undo",
                label: s.undo,
                keys: "⌘Z",
                disabled: !canUndo(),
                run: undo,
            },
            {
                id: "redo",
                label: s.redo,
                keys: "⇧⌘Z",
                disabled: !canRedo(),
                run: redo,
            },
        ],
    }));

    onMount(() => {
        // 任务列表全局面：徽标/进行中提示/Tasks 页共享一份 store——
        // TTL 门内幂等，落地 #/reader 直开也顺手预热
        void taskStore.ensureFresh();
    });

    // 仅在有活跃任务时空闲预取 Reader；已完成预取或无活跃任务时不再调度空回调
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

    /** 深链参数只喂 Home——其余页不携带，narrow 后取 arxivId */
    const homeArxivId = () => {
        const r = route();
        return r.page === "home" ? r.arxivId : undefined;
    };
    const [folded, setFolded] = createSignal(false);
    onMount(() => {
        const key = "texlate-sidebar-folded";
        try {
            setFolded(localStorage.getItem(key) === "1");
        } catch {
            // 同一窗口内仍然可以切换。
        }
    });
    const toggle = () => {
        setFolded(!folded());
        try {
            localStorage.setItem(
                "texlate-sidebar-folded",
                folded() ? "1" : "0",
            );
        } catch {
            // 隐私模式下选择只在本次会话生效。
        }
    };
    return (
        <div class="app" classList={{ "sidebar-folded": folded() }}>
            <MacNavigation folded={folded()} toggle={toggle} />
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
                        {/* keyed：#/reader/A → #/reader/B 整树重挂，不残留上个任务的状态 */}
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
            {/* app 级 toast 栈——窗格外事件回执统一收口（fixed 定位，页面无关） */}
            <ToastHost />
            <PeekHost />
            <MenuHost />
        </div>
    );
}
