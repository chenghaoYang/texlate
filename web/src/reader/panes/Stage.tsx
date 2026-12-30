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
import { onPaper } from "../../theme/onPaper";
import { keysText } from "../../ui/keys";
import { other, type DocId } from "../logic/alignment";
import type { NavController } from "../state/navController";
import { isPaged, narrowWindow, type Mode } from "../state/views";
import Divider, { recallSplit } from "./Divider";
import PaneSlot, { type Workspace } from "./PaneSlot";

const ReadingPane = lazy(() => import("../reading/ReadingPane"));

/** 从链接跳走之后的「返回」与「前进」 */
function Jumps(props: { nav: NavController }) {
    const stack = () => props.nav.navStack;
    const button = (
        source: () => string | undefined,
        names: { link: string; other: string },
        look: { arrow: string; keys: string },
        go: () => void,
    ) => {
        const name = () =>
            (source() ?? "link") === "link" ? names.link : names.other;
        return (
            <button
                type="button"
                class="nav-chip-btn"
                title={`${name()} ${keysText(look.keys)}`}
                onClick={() => go()}
            >
                {look.arrow} {name()}
            </button>
        );
    };
    return (
        <Show when={stack().canBack() || stack().canFwd()}>
            <div class="nav-chip" role="region" aria-label={t.cite.navBackJump}>
                <Show when={stack().canBack()}>
                    {button(
                        () => stack().topSource(),
                        { link: t.cite.navBack, other: t.cite.navBackJump },
                        { arrow: "↩", keys: "⌥←" },
                        () => props.nav.navBack(),
                    )}
                </Show>
                <Show when={stack().canFwd()}>
                    {button(
                        () => stack().nextSource(),
                        { link: t.cite.navFwd, other: t.cite.navFwdJump },
                        { arrow: "↪", keys: "⌥→" },
                        () => props.nav.navFwd(),
                    )}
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
        if (e.target.closest(".pane, .insight-view, .findbar, .nav-chip"))
            return;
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

    recallSplit(nav);
    const paged = () => isPaged(store.mode());
    const surface = createMemo(() => onPaper());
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
                sheet: !paged(),
                swapped: store.swapped(),
                single: store.mode() !== "split",
            }}
            on:contextmenu={cmd.ctxm.onContextMenu}
            on:copy={cmd.onCopy}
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
                        reflow={store.reflow}
                        arxivId={store.task()?.arxiv_id ?? undefined}
                        title={store.title()}
                        shown={store.mode() === "reading"}
                        start={nav.readingStart()}
                        chunks={store.dual()?.chunks}
                        onReady={store.setReading}
                        onDispose={panes.readingGone}
                        onScroll={nav.persistPosition}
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
