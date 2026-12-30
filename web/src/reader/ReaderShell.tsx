// 阅读器。状态与行为在 state/ 里，沿 readerStore → navController → pdfTools →
// commandBus → alignController 单向依赖；这里把它们接起来，再摆好工具栏、页面和浮层。

import {
    createEffect,
    createMemo,
    createSignal,
    Match,
    onCleanup,
    Show,
    Switch,
} from "solid-js";
import { columnOpen } from "../insight/column";
import InsightColumn from "../insight/InsightColumn";
import InsightPage from "../insight/InsightPage";
import { setImmersive } from "../router";
import { onPaper } from "../theme/onPaper";
import { currentPdfTheme, readerPalette } from "../theme/palette";
import { readerActions, type Panel } from "./chrome/actions";
import Blank from "./chrome/Blank";
import Facts from "./chrome/Facts";
import Notice, { noticeShown } from "./chrome/Notice";
import Overlays from "./chrome/Overlays";
import Overview from "./chrome/Overview";
import { createPdfTools } from "./chrome/pdfTools";
import Rail from "./chrome/Rail";
import { createRetreat } from "./chrome/retreat";
import Share from "./chrome/Share";
import TaskProgress from "./chrome/TaskProgress";
import Toolbar from "./chrome/Toolbar";
import { providePageCommands } from "./cmd/pageCommands";
import Stage from "./panes/Stage";
import { createAlignController } from "./state/alignController";
import { createCommandBus } from "./state/commandBus";
import { createNavController } from "./state/navController";
import { createOverview } from "./state/overview";
import { createPanes } from "./state/panes";
import { createReaderStore } from "./state/readerStore";
import { countStay } from "./state/stay";
import { isPaged } from "./state/views";

export default function ReaderShell(props: { taskId: string }) {
    let root!: HTMLDivElement;
    const [panesEl, setPanesEl] = createSignal<HTMLDivElement>();
    let liveEl: HTMLDivElement | undefined;
    let more: HTMLElement | undefined;
    const [bar, setBar] = createSignal<HTMLElement>();
    const [panel, setPanel] = createSignal<Panel>();
    const close = () => setPanel(undefined);

    const store = createReaderStore({ taskId: () => props.taskId });
    const nav = createNavController(store);
    countStay(store);
    const tools = createPdfTools(store);
    const cmd = createCommandBus(
        store,
        nav,
        { panesEl, liveEl: () => liveEl },
        tools,
    );
    const align = createAlignController(store, nav, cmd);
    const panes = createPanes(store, nav, cmd, align);
    const overview = createOverview(() =>
        store.hasPaper() ? store.task()?.arxiv_id : undefined,
    );
    const actions = readerActions({
        store,
        nav,
        cmd,
        tools,
        overview,
        open: setPanel,
        anchor: () => more ?? document.body,
    });
    const find = () => cmd.openFind();
    providePageCommands(store, nav, actions.commands, find);

    // 译好的论文一打开就把侧栏的宽度让出来，不等它取到；还在翻译和打不开的留着侧栏
    const immersed = createMemo(
        () =>
            store.hasPaper() ||
            (!store.info() &&
                !store.fatal() &&
                /^(done|partial)$/.test(store.task()?.status ?? "")),
    );
    createEffect(() => {
        if (!immersed()) return;
        setImmersive(true);
        onCleanup(() => setImmersive(false));
    });

    const insightId = createMemo(() =>
        store.views().includes("insight") ? props.taskId : undefined,
    );
    /** 重排与精读整页是一张纸，工具栏也在这张纸上；中间隔着一条提示时不算 */
    const sheet = () =>
        store.views().includes(store.mode()) &&
        !isPaged(store.mode()) &&
        !noticeShown(store);
    /** 重排时工具栏盖在正文上，往下读就让开；旁边开着精读时不盖 */
    const over = () =>
        sheet() && store.mode() === "reading" && !(columnOpen() && insightId());
    const away = createRetreat(
        () => (over() ? store.reading()?.el : undefined),
        bar,
    );
    const translating = () => !store.fatal() && store.activeTask();
    const paper = createMemo(() => readerPalette(currentPdfTheme()));
    /** 手机宽度里工具条不出现，它的三样进「…」 */
    const railHidden = () =>
        !root.querySelector(".rd-rail")?.getClientRects().length;

    return (
        <div
            ref={(el) => (root = el)}
            class="reader"
            data-page-theme={paper().scheme}
            data-over={over() ? "" : undefined}
            style={paper().style}
        >
            <Toolbar
                store={store}
                nav={nav}
                menu={() => actions.menu(railHidden())}
                onHeading={() => setPanel("facts")}
                onFind={find}
                paper={sheet()}
                away={away()}
                ref={setBar}
                moreRef={(el) => (more = el)}
            />
            <Notice store={store} />
            <Switch fallback={<Blank store={store} />}>
                <Match when={translating() && store.mode() === "insight"}>
                    <div class="reader-row">
                        <div class="panes single sheet" {...onPaper()}>
                            <InsightPage
                                id={props.taskId}
                                title={store.title()}
                            />
                        </div>
                    </div>
                </Match>
                <Match when={translating()}>
                    <TaskProgress
                        task={store.task()}
                        live={store.live()}
                        title={store.title()}
                        onCancel={store.cancelCurrent}
                    />
                </Match>
                <Match when={store.hasPaper()}>
                    <div class="reader-row">
                        <Show when={tools.visible()}>
                            <Rail store={store} nav={nav} tools={tools} />
                        </Show>
                        <Stage
                            on={{ store, nav, cmd, panes }}
                            ref={setPanesEl}
                        />
                        <Show when={store.mode() !== "insight"}>
                            <InsightColumn
                                id={insightId()}
                                title={store.title()}
                            />
                        </Show>
                    </div>
                    <Overlays store={store} nav={nav} cmd={cmd} />
                </Match>
            </Switch>

            <div
                ref={(el) => (liveEl = el)}
                class="sr-only"
                aria-live="polite"
            />
            <Facts store={store} open={panel() === "facts"} onClose={close} />
            <Share
                store={store}
                open={panel() === "share"}
                anchor={() => more ?? document.body}
                onClose={close}
            />
            <Overview
                overview={overview()}
                arxivId={store.task()?.arxiv_id}
                open={panel() === "overview"}
                onClose={close}
            />
        </div>
    );
}
