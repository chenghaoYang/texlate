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
    Show,
    Suspense,
    Switch,
} from "solid-js";
import { render } from "solid-js/web";
import Home from "./pages/Home";
import Tasks from "./pages/Tasks";
import ErrorFallback from "./components/ErrorFallback";
import ToastHost from "./components/ToastHost";
import SidebarGroups from "./library/SidebarGroups";
import PeekHost from "./paper/PeekHost";
import { watchConnection } from "./shell/connection";
import DropHint from "./shell/DropHint";
import Frame from "./shell/Frame";
import { provideGlobalCommands } from "./shell/globals";
import { bindMac } from "./shell/mac";
import KeyHelp from "./shell/KeyHelp";
import { introduceNews, newsShown } from "./shell/news/state";
import Palette from "./shell/palette/Palette";
import { provideReadingPaper } from "./shell/reading";
import { watchTitle } from "./shell/title";
import { MenuHost } from "./ui/menu";
import { bindCommandKeys } from "./ui/commands";
import { watchFigures } from "./ui/figures";
import { watchPictures } from "./ui/pictures";
import { route } from "./router";
import { applyInterfaceTheme, watchAppearance } from "./theme/preferences";
import { taskStore } from "./stores/tasks";
import { t } from "./i18n";

const Reader = lazy(() => import("./pages/Reader"));
const Today = lazy(() => import("./explore/today/TodayPage"));
const Atlas = lazy(() => import("./explore/atlas/AtlasPage"));
const Ask = lazy(() => import("./explore/ask/AskPage"));
const Charts = lazy(() => import("./explore/charts/ChartsPage"));
const Settings = lazy(() => import("./pages/Settings"));
const News = lazy(() => import("./shell/news/News"));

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
    bindCommandKeys();
    provideGlobalCommands();
    provideReadingPaper();
    bindMac(root);
    watchConnection();
    watchPictures();
    watchFigures();
    watchTitle();
    onMount(() => onCleanup(introduceNews()));

    // 侧栏进度、论文库与翻译页共用一份任务列表
    onMount(() => void taskStore.ensureFresh());
    // 论文分组常驻侧栏，内容由论文库提供。直接画在那里而不用 Portal：
    // Portal 里的按键不会经过侧栏，上下键就走不到分组
    onMount(() => {
        const host = document.getElementById("library-sidebar");
        if (host) onCleanup(render(() => <SidebarGroups />, host));
    });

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
                                <span>{t.reader.loading}</span>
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
            <DropHint />
            <Palette />
            <KeyHelp />
            <Show when={newsShown()}>
                <News />
            </Show>
            <ToastHost />
            <PeekHost />
            <MenuHost />
        </>
    );
}
