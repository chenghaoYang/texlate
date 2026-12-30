/**
 * PDF 阅读窗格：基于 pdfjs-dist@6.3 渲染文档页面、文本层、注解层与悬浮卡片。
 */

import "pdfjs-dist/web/pdf_viewer.css";
import "../../styles/pdfjs.css";

import {
    createEffect,
    createSignal,
    onCleanup,
    onMount,
    Show,
    untrack,
} from "solid-js";
import { AnnotationEditorType } from "pdfjs-dist";

import type { Pos } from "../logic/alignment";
import {
    capturePos,
    jumpTo,
    onPaneScroll,
    scrollTopFor,
    type PageGeom,
} from "../logic/sync";
import type { PdfDocLike } from "../cite/citations";
import Icon from "../../components/Icon";
import CiteCard, { CiteCardBody } from "../cards/CiteCard";
import UsagesCard from "../cards/UsagesCard";
import { currentPdfTheme } from "../pdf/pdfTheme";
import { createPdfSession, type PdfSession } from "../pdf/pdfSession";
import {
    createPdfSentOverlay,
    type PdfSentOverlay,
} from "../pdf/pdfSentOverlay";
import { createPdfArxivOverlay } from "../pdf/pdfArxivOverlay";
import { createPdfDestIndex } from "../pdf/pdfDestIndex";
import {
    attachWheelForward,
    createDestFlash,
    createPdfInspect,
    createPdfNav,
    resolveExplicitDestPos,
    type PaneHandle,
    type PdfPaneProps,
} from "../pdf/pdfAnchors";
import { usePdfCards } from "../pdf/pdfCards";
import { cleanCopies } from "../pdf/cleanCopy";
import { createFigureZoom } from "../pdf/figureZoom";
import { attachPdfPinch } from "../pdf/pdfPinch";
import { h } from "../pdf/strings";
import FigureLightbox from "./FigureLightbox";
import { t } from "../../i18n";
import { toast } from "../../stores/toastStore";

const clampViewportFrac = (v?: number): number =>
    v != null && Number.isFinite(v) ? Math.min(Math.max(v, 0.12), 0.78) : 0.18;

export default function PdfPane(props: PdfPaneProps) {
    let paneEl!: HTMLDivElement;
    let stageEl!: HTMLDivElement;
    let containerEl!: HTMLDivElement;
    let viewerEl!: HTMLDivElement;

    const [session, setSession] = createSignal<PdfSession | null>(null);

    const pdfDoc = (): PdfDocLike | null =>
        (session()?.document() ?? null) as unknown as PdfDocLike | null;
    const pageDivOf = (page: number) => session()?.pageDiv(page);

    // 3 级懒加载 dest/seqPage 索引（首开仅扫 currentPage ± 2）
    const destIndex = createPdfDestIndex({
        pdfDoc,
        numPages: () => session()?.numPages() ?? 0,
        currentPage: () => session()?.pageNumber() ?? 1,
        skipTlxs: () => !!props.hasSentmap,
    });

    const flash = createDestFlash({
        pageDiv: pageDivOf,
        destIndex,
        pdfDoc,
    });
    let sentOverlay: PdfSentOverlay | undefined;
    let arxivOverlay: { dispose(): void } | undefined;

    const inspect = createPdfInspect({
        container: () => session()?.viewer.container,
        destIndex,
        pageDiv: pageDivOf,
        openCard: (a) => cards.openCard(a),
        openUsagesFor: (tgt, a, at) => cards.openUsagesFor(tgt, a, at),
    });

    const cards = usePdfCards({
        session,
        paneEl: () => paneEl,
        pdfDoc,
        destIndex,
        pageDiv: pageDivOf,
        citeIndex: () => props.citeIndex,
        citeMeta: (key) => props.citeMeta?.(key),
        destAtPoint: (x, y, tol, opts) => inspect.destAtPoint(x, y, tol, opts),
    });

    const nav = createPdfNav({
        session,
        pdfDoc,
        getHandle: () => handle,
        destNames: destIndex.destNames,
        closeAll: cards.closeAll,
        onNavBegin: () => props.onNavBegin?.(),
        onDestJump: (dest, pre, post, source) =>
            props.onDestJump?.(dest, pre, post, source),
        flashDest: flash.flashDest,
    });

    const figures = createFigureZoom({
        busy: () => cards.card() != null || cards.ucard() != null,
    });

    let geomCache: PageGeom[] | null = null;
    let hasLayout = false;
    const invalidateGeom = () => {
        geomCache = null;
    };

    /** 看得见、量得出大小，才排得了 */
    const canSync = (): boolean => {
        const s = session();
        const c = s?.viewer.container;
        return (
            !!s &&
            !!c &&
            s.loaded() &&
            s.numPages() > 0 &&
            untrack(() => props.visible !== false) &&
            c.clientWidth > 0 &&
            c.clientHeight > 0
        );
    };

    let abortPinch = () => {};
    let prevScaleValue = untrack(() => props.scaleValue);

    /** 换大小、停到该停的地方，两样做完才让 PDF.js 画，中间那一屏不画出来 */
    const applyScaleWith = (
        nextZoom: string,
        afterScale: () => boolean | void,
    ): boolean => {
        const s = session()!;
        const viewer = s.viewer as unknown as {
            defaultRenderingQueue?: boolean;
            update(): void;
        };
        const prevQueue = viewer.defaultRenderingQueue;
        viewer.defaultRenderingQueue = false;
        let shouldUpdate = true;
        try {
            s.applyScale(nextZoom);
            shouldUpdate = afterScale() !== false;
        } finally {
            if (prevQueue !== undefined)
                viewer.defaultRenderingQueue = prevQueue;
        }
        if (shouldUpdate) viewer.update();
        return shouldUpdate;
    };

    /** 缩放、换宽度、从藏着到露出来，都走这一处：重排一次，停在原来读到的地方 */
    const syncLayout = (targetPos?: Pos, scaleOverride?: string): boolean => {
        abortPinch();
        if (!canSync()) return false;
        const s = session()!;
        const sv =
            scaleOverride ?? untrack(() => props.scaleValue) ?? "page-width";
        if (scaleOverride !== undefined) prevScaleValue = scaleOverride;
        const force = !hasLayout || targetPos !== undefined;
        const prevScale = Number(s.viewer.currentScale) || 0;
        const anchor =
            targetPos ?? (hasLayout ? capturePos(handle) : undefined);
        applyScaleWith(sv, () => {
            const nextScale = Number(s.viewer.currentScale) || 0;
            if (
                !force &&
                prevScale > 0 &&
                Math.abs(nextScale - prevScale) <= 1e-3
            ) {
                return false;
            }
            invalidateGeom();
            if (anchor) jumpTo(handle, anchor);
            hasLayout = true;
            return true;
        });
        return true;
    };

    let edSelected = false;

    const handle: PaneHandle = {
        side: untrack(() => props.side),
        get el() {
            const s = session();
            if (!s) throw new Error("PdfPane: session not mounted");
            return s.viewer.container;
        },
        get session() {
            return session();
        },
        get sentOverlay() {
            return sentOverlay;
        },
        get destIndex() {
            return destIndex;
        },
        pages(): PageGeom[] {
            const s = session();
            const c = s?.viewer.container;
            if (!c || c.clientWidth <= 0) return [];
            if (geomCache) return geomCache;
            const views = s?.pageViews() ?? [];
            const out: PageGeom[] = [];
            views.forEach((v, i) => {
                if (v?.div)
                    out.push({
                        page: i + 1,
                        top: v.div.offsetTop,
                        height: v.div.offsetHeight,
                    });
            });
            geomCache = out;
            return out;
        },
        numPages: () => session()?.numPages() ?? 0,
        pageNumber: () => session()?.pageNumber() ?? 1,
        gotoPage: (n) => session()?.gotoPage(n),
        setScaleValue: (v) => session()?.setScaleValue(v),
        setScale: (v) => session()?.setScale(v),
        syncLayout,
        capture() {
            return capturePos(this);
        },
        jump(pos, viewportFrac) {
            if (viewportFrac != null && Number.isFinite(viewportFrac)) {
                jumpTo(this, {
                    ...pos,
                    viewport: clampViewportFrac(viewportFrac),
                });
                return;
            }
            jumpTo(this, pos);
        },
        scrollTopFor(pos) {
            return scrollTopFor(this, pos);
        },
        goToDest: (dest, source = "outline") => void nav.goToDest(dest, source),
        annotate(on) {
            session()?.setAnnotationEditorMode(
                on ? AnnotationEditorType.HIGHLIGHT : AnnotationEditorType.NONE,
            );
        },
        escOpen: (l) =>
            l === "lightbox"
                ? figures.opened() !== null
                : l === "cite" &&
                  (cards.card() != null || cards.ucard() != null),
        escClose: (l) => {
            if (l === "lightbox") figures.close();
            else if (l === "cite") cards.closeAll();
        },
        pdfjsState: () => ({
            armed: (session()?.annotationEditorMode() ?? 0) !== 0,
            selected: edSelected,
        }),
        seqPage: (seq) => {
            const hit = destIndex.seqPageMap.get(seq);
            if (hit) return hit.page;
            // 缺失时按需触发全页扫描（Tier 3a，需显式开启 seq 解析）
            void destIndex.ensureAllPages({ needSeq: true });
            return null;
        },
        posAtPoint: (x, y) => {
            const c = session()?.viewer.container;
            if (!c) return null;
            const pg = c.ownerDocument
                .elementFromPoint(x, y)
                ?.closest<HTMLElement>("[data-page-number]");
            if (!pg || !c.contains(pg)) return null;
            const page = Number(pg.getAttribute("data-page-number"));
            if (!Number.isFinite(page) || page < 1) return null;
            const r = pg.getBoundingClientRect();
            return {
                page,
                fraction:
                    r.height > 0
                        ? Math.min(Math.max((y - r.top) / r.height, 0), 1)
                        : 0,
                x:
                    r.width > 0
                        ? Math.min(Math.max((x - r.left) / r.width, 0), 1)
                        : 0,
            };
        },
        flashAtPos: flash.flashAtPos,
        flashDest: flash.flashDest,
        ...inspect,
        openUsagesFor: cards.openUsagesFor,
        mirrorDest: nav.mirrorDest,
        resolveDestPos: async (dest) => {
            if (typeof dest === "string") {
                const pt = await destIndex.resolveDest(dest);
                return pt
                    ? {
                          page: pt.page,
                          fraction: pt.frac,
                          x: pt.fx ?? undefined,
                      }
                    : null;
            }
            if (Array.isArray(dest)) {
                const d = pdfDoc();
                return d ? resolveExplicitDestPos(d, dest, 0) : null;
            }
            return null;
        },
        dests: () => destIndex.destNames,
    };

    const paletteKeyOf = () => {
        const th = currentPdfTheme();
        return th ? `${th.background}|${th.foreground}` : "";
    };
    let prevPaletteKey = "";

    onMount(() => {
        const kept = untrack(() => props.highlights);
        prevPaletteKey = paletteKeyOf();
        const s = createPdfSession({
            url: untrack(() => props.url),
            side: untrack(() => props.side),
            container: containerEl,
            viewerEl,
            active: () => props.active ?? true,
            onReady() {
                invalidateGeom();
                if (canSync()) {
                    syncLayout(props.takeTargetPos?.());
                }
                props.onReady?.(handle);
                // Tier 1：首屏第 1 页出图后再扫当前视口页 ±2，避免抢占首屏 render()
                void s.whenFirstPageRendered().then(
                    () => {
                        if (session() === s) {
                            destIndex.scanWindow(s.pageNumber());
                            if (props.visible !== false) props.onSettled?.();
                        }
                    },
                    () => {
                        if (session() === s && props.visible !== false) {
                            props.onSettled?.();
                        }
                    },
                );
            },
            highlights: kept && {
                ...kept,
                side: untrack(() => props.side),
                onLost: (count) =>
                    toast.err(h.lost(count), { key: "highlights:lost" }),
            },
        });
        sentOverlay = createPdfSentOverlay(s);
        arxivOverlay = createPdfArxivOverlay(s, () => props.currentArxivId);
        setSession(s);

        const detachWheel = attachWheelForward(
            paneEl,
            () => s.viewer.container,
        );

        const leaveCopies = cleanCopies(containerEl, s.normalizeSelectionText);
        const leaveFigures = figures.attach(stageEl, containerEl, s);
        const pinch = attachPdfPinch({
            session: s,
            stage: stageEl,
            container: containerEl,
            viewer: viewerEl,
            ready: canSync,
            onStart() {
                figures.clear();
                cards.closeAll();
                props.onActivate?.();
            },
            commit(zoom, settle) {
                applyScaleWith(zoom, () => {
                    invalidateGeom();
                    settle();
                    hasLayout = true;
                });
                prevScaleValue = zoom;
                props.onZoom?.(zoom);
            },
        });
        abortPinch = pinch.cancel;

        onCleanup(() => {
            abortPinch = () => {};
            pinch.dispose();
            leaveFigures();
            leaveCopies();
            detachWheel();
            destIndex.abort();
            props.onDispose?.(handle);
            arxivOverlay?.dispose();
            arxivOverlay = undefined;
            sentOverlay?.dispose();
            sentOverlay = undefined;
            s.dispose();
            setSession(null);
        });
    });

    // 纸色变了就重画；刚打开时已经按当时的纸色画好，不必再画一遍
    createEffect(() => {
        const s = session();
        if (!s || !s.loaded()) return;
        const key = paletteKeyOf();
        if (key === prevPaletteKey) return;
        prevPaletteKey = key;
        s.applyTheme();
    });

    // 可见性 false → true：0ms 同步重算布局并消费待恢复位置
    let prevVisible = untrack(() => props.visible !== false);
    createEffect(() => {
        const vis = props.visible !== false;
        const turnedVisible = vis && !prevVisible;
        prevVisible = vis;
        if (!vis) abortPinch();
        if (turnedVisible && canSync()) {
            syncLayout(props.takeTargetPos?.());
        }
    });

    // 缩放值变化：可见且完成首排后统一经 syncLayout 原子更新（untrack visible，避免与 visible effect 双触）
    createEffect(() => {
        const next = props.scaleValue;
        if (next === prevScaleValue) return;
        prevScaleValue = next;
        if (untrack(() => props.visible !== false) && hasLayout) {
            syncLayout();
        }
    });

    // 几何缓存失效 + editingstateschanged + 翻页滑窗扫
    createEffect(() => {
        const s = session();
        if (!s) return;
        const bus = s.eventBus;
        for (const ev of [
            "scalechanging",
            "rotationchanging",
            "pagesinit",
            "pagesloaded",
            "pagesdestroy",
        ]) {
            bus.on(ev, invalidateGeom);
        }
        const onEdState = (e: object) => {
            const d = e as {
                details?: { hasSelectedEditor?: boolean };
                hasSelectedEditor?: boolean;
            };
            edSelected = !!(
                d.details?.hasSelectedEditor ?? d.hasSelectedEditor
            );
        };
        const onPageChange = (e: { pageNumber?: number }) => {
            if (typeof e?.pageNumber === "number") {
                destIndex.scanWindow(e.pageNumber);
            }
        };
        bus.on("editingstateschanged", onEdState);
        bus.on("pagechanging", onPageChange);

        // 容器宽度变化（分栏拖条 / 侧栏展开）：仅在已可见且宽度变化 ≥2px 时防抖 80ms 重算相对缩放；
        // 隐藏态与 false → true 切换分别由 canSync 与 visible effect 接管。
        const isRelativeScale = (sv: string) =>
            sv === "page-width" || sv === "page-fit" || sv === "auto";
        const container = s.viewer.container;
        let lastWidth = container.clientWidth;
        let fitTimer: number | undefined;

        const ro =
            typeof ResizeObserver === "function"
                ? new ResizeObserver(() => {
                      if (untrack(() => props.dividerDragging)) return;
                      const nextW = container.clientWidth;
                      if (nextW <= 0) {
                          lastWidth = 0;
                          if (fitTimer !== undefined) {
                              window.clearTimeout(fitTimer);
                              fitTimer = undefined;
                          }
                          return;
                      }
                      const wasHidden = lastWidth <= 0;
                      if (wasHidden) {
                          lastWidth = nextW;
                          invalidateGeom();
                          if (
                              !hasLayout &&
                              untrack(() => props.visible !== false)
                          ) {
                              syncLayout(props.takeTargetPos?.());
                          }
                          return;
                      }
                      if (Math.abs(nextW - lastWidth) < 2) return;
                      invalidateGeom();
                      lastWidth = nextW;
                      if (fitTimer !== undefined) {
                          window.clearTimeout(fitTimer);
                          fitTimer = undefined;
                      }
                      fitTimer = window.setTimeout(() => {
                          fitTimer = undefined;
                          if (untrack(() => props.dividerDragging)) return;
                          const sv =
                              untrack(() => props.scaleValue) ?? "page-width";
                          if (isRelativeScale(sv)) syncLayout();
                      }, 80);
                  })
                : null;
        ro?.observe(container);

        onPaneScroll(container, () => props.onScroll?.());

        onCleanup(() => {
            for (const ev of [
                "scalechanging",
                "rotationchanging",
                "pagesinit",
                "pagesloaded",
                "pagesdestroy",
            ]) {
                bus.off(ev, invalidateGeom);
            }
            bus.off("editingstateschanged", onEdState);
            bus.off("pagechanging", onPageChange);
            if (fitTimer !== undefined) {
                window.clearTimeout(fitTimer);
                fitTimer = undefined;
            }
            ro?.disconnect();
        });
    });

    // 文档标题上报
    createEffect(() => {
        const title = session()?.meta().title;
        if (title) props.onDocTitle?.(title);
    });

    // 页码上报
    createEffect(() => {
        const s = session();
        if (!s) return;
        props.onPageChange?.(s.pageNumber(), s.numPages());
    });

    // 首屏加载失败时同样释放次级资源门控
    createEffect(() => {
        if (session()?.error() && props.visible !== false) {
            props.onSettled?.();
        }
    });

    return (
        <div
            ref={(el) => (paneEl = el)}
            class="pane pane-pdf"
            classList={{ active: !!props.active }}
            data-side={props.side}
            onPointerDown={() => props.onActivate?.()}
        >
            <div class="pane-body">
                {/* pdfjs-dist@6.3 硬约束 DOM 壳：pdf-stage(relative) → pdf-container(absolute;inset:0;overflow:auto) → .pdfViewer */}
                <div ref={(el) => (stageEl = el)} class="pdf-stage">
                    {/* 不继承界面的语言：PDF.js 不按语言量每行字有多宽，跟着中文界面排会宽出 5–8%，
                        选中的字和指针底下的对不上。文件写明了语言时，PDF.js 标在 .pdfViewer 上 */}
                    <div
                        ref={(el) => (containerEl = el)}
                        class="pdf-container"
                        tabindex="0"
                        lang=""
                    >
                        <div ref={(el) => (viewerEl = el)} class="pdfViewer" />
                    </div>
                    <Show when={figures.hover()}>
                        {(figure) => (
                            <button
                                type="button"
                                class="fig-zoom-btn"
                                style={{
                                    top: `${Math.round(figure().top)}px`,
                                    left: `${Math.round(figure().left)}px`,
                                }}
                                title={t.pane.figZoom}
                                aria-label={t.pane.figZoom}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    figures.open(figure());
                                }}
                            >
                                <Icon name="expand" size={14} />
                            </button>
                        )}
                    </Show>
                </div>
                <Show when={figures.opened()} keyed>
                    {(figure) => (
                        <FigureLightbox
                            {...figure}
                            fallbackFocus={() => containerEl}
                            onClose={figures.close}
                        />
                    )}
                </Show>
                <Show when={cards.card()}>
                    {(c) => (
                        <CiteCard
                            rect={c().rect}
                            onCardEnter={cards.onCardEnter}
                            onCardLeave={cards.onCardLeave}
                        >
                            <CiteCardBody
                                entry={c().entry}
                                meta={() => {
                                    const en = c().entry;
                                    return en
                                        ? props.citeMeta?.(en.key)
                                        : undefined;
                                }}
                                lookUp={() => {
                                    const en = c().entry;
                                    return en && props.citeLookUp?.(en);
                                }}
                                loading={c().loading}
                                notFound={c().notFound}
                                kept={props.citeKept?.(cards.citeKey(c()))}
                                onShowUsages={
                                    destIndex.destNames.has(c().dest) ||
                                    destIndex.destSites.get(c().dest)?.length
                                        ? () =>
                                              cards.openUsagesFor(
                                                  c().dest,
                                                  cards.curAnchor(),
                                              )
                                        : undefined
                                }
                                usagesCount={
                                    destIndex.destSites.get(c().dest)?.length
                                }
                                onToggleKeep={
                                    props.onToggleKeep
                                        ? () =>
                                              props.onToggleKeep?.(
                                                  cards.citeKey(c()),
                                                  cards.keepPayload(c()),
                                              )
                                        : undefined
                                }
                                onTranslate={
                                    props.onTranslateRef
                                        ? () =>
                                              props.onTranslateRef?.(
                                                  c().entry ?? {
                                                      key: cards.citeKey(c()),
                                                      order: 0,
                                                      label: "",
                                                      text: "",
                                                  },
                                              )
                                        : undefined
                                }
                                refTask={props.refStatusOf}
                                onJump={() => {
                                    const ls = session()?.linkService;
                                    if (ls) void ls.goToDestination(c().dest);
                                    cards.closeCard();
                                }}
                            />
                        </CiteCard>
                    )}
                </Show>
                <Show when={cards.ucard()}>
                    {(u) => (
                        <UsagesCard
                            rect={u().rect}
                            entry={u().entry}
                            onCardEnter={cards.onCardEnter}
                            onCardLeave={cards.onCardLeave}
                            onJump={(s) => {
                                const j = cards.usageJumps()[s.order];
                                const ls = session()?.linkService;
                                if (j && ls)
                                    void ls.goToDestination([
                                        j.page - 1,
                                        { name: "XYZ" },
                                        null,
                                        j.y,
                                        null,
                                    ]);
                                cards.closeUcard();
                            }}
                            onJumpTarget={() => {
                                const ls = session()?.linkService;
                                if (ls)
                                    void ls.goToDestination(
                                        u().entry.target.id,
                                    );
                                cards.closeUcard();
                            }}
                        />
                    )}
                </Show>
                <Show when={!session()?.loaded() && !session()?.error()}>
                    <div class="pane-veil">
                        <div
                            class="spinner"
                            role="status"
                            aria-label={t.pane.pdfLoading}
                        />
                    </div>
                </Show>
                <Show when={session()?.error()}>
                    {(e) => (
                        <div
                            class="pane-veil pane-error"
                            style={{ "flex-direction": "column", gap: "8px" }}
                        >
                            <span>
                                {t.pane.pdfError}
                                {e()}
                            </span>
                            <Show when={props.onReload}>
                                <button
                                    type="button"
                                    class="btn-ghost"
                                    onClick={() => props.onReload?.()}
                                >
                                    {t.reader.retry}
                                </button>
                            </Show>
                        </div>
                    )}
                </Show>
            </div>
        </div>
    );
}
