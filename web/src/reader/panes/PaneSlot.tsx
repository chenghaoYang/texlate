// 原文或译文的那一栏。内容按产物的种类来画：分页的 PDF、arXiv 的网页，或者逐段的文字。

import {
    createMemo,
    createSignal,
    lazy,
    Match,
    Show,
    Suspense,
    Switch,
} from "solid-js";
import type { KeptRef } from "../../api/client";
import { t } from "../../i18n";
import { keptRefs } from "../../stores/keptRefs";
import { taskStore } from "../../stores/tasks";
import { other, type DocId, type Pos } from "../logic/alignment";
import type { CommandBus } from "../state/commandBus";
import type { NavController } from "../state/navController";
import type { Panes } from "../state/panes";
import type { AnyHandle, ReaderStore } from "../state/readerStore";
import PdfPane from "./PdfPane";

// 多数论文是 PDF，和阅读器一起加载，不多等一趟；另外两种用到时再取
const DomPane = lazy(() => import("./DomPane"));
const HtmlPane = lazy(() => import("./HtmlPane"));

export interface Workspace {
    store: ReaderStore;
    nav: NavController;
    cmd: CommandBus;
    panes: Panes;
}

const Missing = () => (
    <div class="pane-veil pane-empty">
        <p class="muted">{t.reader.docMissing}</p>
    </div>
);

const Waiting = () => (
    <div class="pane-veil">
        <div class="spinner" role="status" aria-label={t.pane.pdfLoading} />
    </div>
);

export default function PaneSlot(props: { on: Workspace; side: DocId }) {
    // eslint-disable-next-line solid/reactivity -- 左右各挂一个，挂上之后不换
    const { side, on } = props;
    const { store, nav, cmd, panes } = on;
    /** 没打开成功时点「重试」，换个号就重新挂一遍 */
    const [tries, setTries] = createSignal(0);

    const shown = () => store.paneVisible(side);
    /** PDF 露出来过才加载，之后藏起来也留着；网页和文字两侧都要，复制对照时从另一侧取 */
    const used = createMemo<boolean>((was) => was || shown(), false);
    const active = () => store.active() === side;
    const version = () => store.info()?.documents[side]?.version || undefined;
    const arxivId = () => store.task()?.arxiv_id ?? null;
    const common = {
        side,
        onReady: (pane: AnyHandle) => panes.ready(side, pane),
        onDispose: (pane: AnyHandle) => panes.gone(side, pane),
        onActivate: () => store.setActive(side),
        onScroll: () => nav.onUserScroll(side),
        onNavBegin: nav.onNavBegin,
        onDestJump: (
            dest: unknown,
            from: Pos,
            to: Pos,
            source?: "link" | "outline",
        ) => nav.onDestJump(side, dest, from, to, source),
    };
    const cites = {
        citeMeta: store.citeMeta,
        citeLookUp: store.citeLookUp,
        citeKept: (key: string) => keptRefs.isKept(key),
        onToggleKeep: (key: string, what: KeptRef) =>
            keptRefs.toggle(store.taskId(), key, what),
    };
    const share = () =>
        side === "original" ? nav.splitPct() : 1 - nav.splitPct();

    return (
        <div
            class="pane-slot"
            style={{
                display: shown() ? "" : "none",
                "--split-grow": store.mode() === "split" ? share() : undefined,
            }}
        >
            <Suspense fallback={<Waiting />}>
                <Switch>
                    <Match when={store.view() === "html"}>
                        <HtmlPane
                            {...common}
                            active={active()}
                            zoom={store.zoom()}
                            currentArxivId={arxivId()}
                            chunks={store.dual()?.chunks ?? []}
                            canRetranslate={store.canRetranslate()}
                            onRetranslate={(seq) => store.retranslateChunk(seq)}
                            isRetxPending={store.isRetxPending}
                        />
                    </Match>
                    <Match when={store.view() === "dom"}>
                        <Show when={version()} keyed fallback={<Missing />}>
                            <DomPane
                                {...common}
                                {...cites}
                                active={active()}
                                zoom={store.zoom()}
                                currentArxivId={arxivId()}
                                url={store.docUrl(side)}
                                chunks={store.dual()?.chunks ?? []}
                                onUsageIndex={(index) =>
                                    store.setUsageIndex(side, index)
                                }
                                pairUsageIndex={() =>
                                    store.usageIndexOf(other(side))
                                }
                            />
                        </Show>
                    </Match>
                    <Match when={store.isPdf() && used()}>
                        <Show
                            when={version() && `${version()}#${tries()}`}
                            keyed
                            fallback={<Missing />}
                        >
                            <PdfPane
                                {...common}
                                {...cites}
                                active={active()}
                                url={store.docUrl(side)}
                                highlights={{
                                    shelf: store.highlights(),
                                    version: version()!,
                                }}
                                visible={shown()}
                                dividerDragging={nav.dividerDragging()}
                                hasSentmap={store.sentmap() !== null}
                                takeTargetPos={() => panes.takeTarget(side)}
                                scaleValue={store.zoom()}
                                onZoom={(zoom) => nav.applyZoom(zoom, side)}
                                currentArxivId={arxivId()}
                                citeIndex={store.citeIndex()}
                                onTranslateRef={(ref) =>
                                    cmd.translateEntry(ref)
                                }
                                refStatusOf={(id) => taskStore.taskByArxiv(id)}
                                onPageChange={() => nav.track(side)}
                                onSettled={() => store.setPdfSettled(true)}
                                onDocTitle={(title) =>
                                    store.setDocTitles((now) => ({
                                        ...now,
                                        [side]: title,
                                    }))
                                }
                                onReload={() => setTries((n) => n + 1)}
                            />
                        </Show>
                    </Match>
                </Switch>
            </Suspense>
            <Show when={nav.drift()[side]}>
                <button
                    type="button"
                    class="jump-back"
                    onClick={() => nav.jumpBack(side)}
                >
                    ⌖ {t.reader.jumpBack}
                </button>
            </Show>
        </div>
    );
}
