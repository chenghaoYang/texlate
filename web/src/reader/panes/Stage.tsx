// 工具栏下面放论文的地方：左右两栏、重排和精读。用过一次的视图留着，切回来不必重新加载；
// 没用过的不加载。

import {
    createMemo,
    lazy,
    onCleanup,
    onMount,
    Show,
    Suspense,
    untrack,
} from "solid-js";
import type { ReadingSpot } from "../../api/client";
import Icon from "../../components/Icon";
import { t } from "../../i18n";
import InsightPage from "../../insight/InsightPage";
import { onPaper } from "../chrome/onPaper";
import { other, type DocId } from "../logic/alignment";
import type { NavController } from "../state/navController";
import { narrowWindow, type Mode } from "../state/views";
import Divider, { keepSplit } from "./Divider";
import PaneSlot, { PdfPane, type Workspace } from "./PaneSlot";

const ReadingPane = lazy(() => import("../reading/ReadingPane"));

/** 从链接跳走之后的「返回」与「前进」 */
function Jumps(props: { nav: NavController }) {
    const stack = () => props.nav.navStack;
    const label = (source: string | undefined, link: string, other: string) =>
        !source || source === "link" ? link : other;
    return (
        <Show when={stack().canBack() || stack().canFwd()}>
            <div class="nav-chip" role="region" aria-label={t.cite.navBackJump}>
                <Show when={stack().canBack()}>
                    <button
                        type="button"
                        class="nav-chip-btn"
                        onClick={() => props.nav.navBack()}
                    >
                        ↩{" "}
                        {label(
                            stack().topSource(),
                            t.cite.navBack,
                            t.cite.navBackJump,
                        )}
                    </button>
                </Show>
                <Show when={stack().canFwd()}>
                    <button
                        type="button"
                        class="nav-chip-btn"
                        onClick={() => props.nav.navFwd()}
                    >
                        ↪{" "}
                        {label(
                            stack().nextSource(),
                            t.cite.navFwd,
                            t.cite.navFwdJump,
                        )}
                    </button>
                </Show>
                <button
                    type="button"
                    class="nav-chip-close"
                    title={t.pane.close}
                    aria-label={t.pane.close}
                    onClick={() => props.nav.clearNav()}
                >
                    <Icon name="close" size={12} />
                </button>
            </div>
        </Show>
    );
}

/** 指针停在分界线或页面外的空白处时，滚轮照样推动正在看的那一栏 */
function forwardWheel(
    row: HTMLElement,
    scroller: () => HTMLElement | undefined,
) {
    const onWheel = (e: WheelEvent) => {
        if (e.ctrlKey || e.metaKey || !(e.target instanceof Element)) return;
        if (e.target.closest(".pane, .insight-view")) return;
        const step = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
        scroller()?.scrollBy(e.deltaX * step, e.deltaY * step);
    };
    row.addEventListener("wheel", onWheel, { passive: true });
    onCleanup(() => row.removeEventListener("wheel", onWheel));
}

export default function Stage(props: {
    on: Workspace;
    ref(el: HTMLDivElement): void;
}) {
    // eslint-disable-next-line solid/reactivity -- 几个控制器在阅读器打开期间不换
    const { on } = props;
    const { store, nav, cmd, panes } = on;
    let row!: HTMLDivElement;

    keepSplit(nav);
    const paged = () => !["reading", "insight"].includes(store.mode());
    /** 精读不印在纸上，用界面的颜色 */
    const surface = createMemo(() => onPaper(store.mode() !== "insight"));
    const pdfUsed = createMemo<boolean>((used) => used || paged(), false);
    const readingUsed = createMemo<boolean>(
        (used) => used || store.mode() === "reading",
        false,
    );

    /** 从重排去看左右两栏；窗口窄或另一栏没有内容时，只看 `side` 那一栏 */
    const toPanes = (side: DocId, at?: ReadingSpot) => {
        const wanted: Mode[] = [
            narrowWindow() ? side : "split",
            side,
            other(side),
        ];
        const next = wanted.find((mode) => store.views().includes(mode));
        if (next) nav.planModeChange(next, at && { at: { spot: at } });
    };

    onMount(() => {
        if (store.isPdf()) void PdfPane.preload().catch(() => {});
        forwardWheel(row, () => {
            try {
                if (paged()) return store.handles()[store.active()]?.el;
                return store.mode() === "reading"
                    ? store.reading()?.el
                    : undefined;
            } catch {
                return undefined; // 这一栏正在换版本
            }
        });
    });

    return (
        <div
            class="panes"
            ref={(el) => {
                row = el;
                untrack(() => props.ref(el));
            }}
            data-theme={surface()["data-theme"]}
            classList={{
                ...surface().classList,
                swapped: store.swapped(),
                single: store.mode() !== "split",
            }}
            on:contextmenu={cmd.ctxm.onContextMenu}
        >
            <Show when={pdfUsed()}>
                <PaneSlot on={on} side="original" />
            </Show>
            <Show when={store.mode() === "split"}>
                <Divider store={store} nav={nav} row={() => row} />
            </Show>
            <Show when={pdfUsed()}>
                <PaneSlot on={on} side="translated" />
            </Show>
            <Show when={readingUsed()}>
                <Suspense>
                    <ReadingPane
                        taskId={store.taskId()}
                        version={store.info()?.dual_url ?? ""}
                        arxivId={store.task()?.arxiv_id ?? undefined}
                        title={store.title()}
                        shown={store.mode() === "reading"}
                        start={nav.readingStart()}
                        onReady={store.setReading}
                        onDispose={panes.readingGone}
                        onScroll={nav.persistPosition}
                        onReferences={() => {}}
                        onPanes={toPanes}
                    />
                </Suspense>
            </Show>
            <Show
                when={store.mode() === "insight"}
                fallback={<Jumps nav={nav} />}
            >
                <InsightPage id={store.taskId()} title={store.title()} />
            </Show>
        </div>
    );
}
