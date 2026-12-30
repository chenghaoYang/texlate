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

import {
    capturePos,
    jumpTo,
    onPaneScroll,
    scrollTopFor,
    type PageGeom,
} from "../logic/sync";
import type { PdfDocLike } from "../cite/citations";
import CiteCard, { CiteCardBody } from "../cards/CiteCard";
import UsagesCard from "../cards/UsagesCard";
import { currentPdfTheme } from "../pdf/pdfTheme";
import { createPdfSession, type PdfSession } from "../pdf/pdfSession";
import {
    createPdfSentOverlay,
    type PdfSentOverlay,
} from "../pdf/pdfSentOverlay";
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
import { h } from "../pdf/strings";
import FindBar from "./FindBar";
import { t } from "../../i18n";
import { toast } from "../../stores/toastStore";

const clampViewportFrac = (v?: number): number =>
    v != null && Number.isFinite(v) ? Math.min(Math.max(v, 0.12), 0.78) : 0.18;

export default function PdfPane(props: PdfPaneProps) {
    let paneEl!: HTMLDivElement;
    let containerEl!: HTMLDivElement;
    let viewerEl!: HTMLDivElement;
    let findInput: HTMLInputElement | undefined;

    const [session, setSession] = createSignal<PdfSession | null>(null);
    const [findOpen, setFindOpen] = createSignal(false);

    const pdfDoc = (): PdfDocLike | null =>
        (session()?.document() ?? null) as unknown as PdfDocLike | null;
    const pageDivOf = (page: number) => session()?.pageDiv(page);

    // 3 级懒加载 dest/seqPage 索引（首开仅扫 currentPage ± 2）
    const destIndex = createPdfDestIndex({
        pdfDoc,
        numPages: () => session()?.numPages() ?? 0,
        currentPage: () => session()?.pageNumber() ?? 1,
    });

    const flash = createDestFlash({
        pageDiv: pageDivOf,
        destIndex,
        pdfDoc,
    });
    let sentOverlay: PdfSentOverlay | undefined;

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

    let geomCache: PageGeom[] | null = null;
    const invalidateGeom = () => {
        geomCache = null;
    };

    const openFind = (query?: string) => {
        setFindOpen(true);
        props.onActivate?.();
        queueMicrotask(() => {
            if (query != null && findInput) {
                findInput.value = query;
                findInput.dispatchEvent(new Event("input", { bubbles: true }));
            }
            findInput?.focus();
            if (query != null) findInput?.select();
        });
    };

    /** 焦点回到页面上，方向键和空格接着就能翻 */
    const closeFind = () => {
        setFindOpen(false);
        containerEl.focus({ preventScroll: true });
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
            if (geomCache) return geomCache;
            const views = session()?.pageViews() ?? [];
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
        openFind,
        goToDest: (dest) => void nav.goToDest(dest, "outline"),
        annotate(on) {
            session()?.setAnnotationEditorMode(
                on ? AnnotationEditorType.HIGHLIGHT : AnnotationEditorType.NONE,
            );
        },
        escOpen: (l) =>
            l === "cite"
                ? cards.card() != null || cards.ucard() != null
                : l === "find" && findOpen(),
        escClose: (l) => {
            if (l === "cite") {
                cards.closeAll();
            } else if (l === "find") {
                session()?.eventBus.dispatch("findbarclose", {});
                closeFind();
            }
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

    onMount(() => {
        const kept = untrack(() => props.highlights);
        const s = createPdfSession({
            url: untrack(() => props.url),
            container: containerEl,
            viewerEl,
            scaleValue: () => props.scaleValue ?? "page-width",
            active: () => props.active ?? true,
            onReady() {
                invalidateGeom();
                props.onReady?.(handle);
                // Tier 1：仅扫当前视口页 ±2（打开 100 页仅扫 ≤5 页）
                destIndex.scanWindow(s.pageNumber());
            },
            highlights: kept && {
                ...kept,
                side: untrack(() => props.side),
                onLost: (count) =>
                    toast.err(h.lost(count), { key: "highlights:lost" }),
            },
        });
        sentOverlay = createPdfSentOverlay(s);
        setSession(s);

        const detachWheel = attachWheelForward(
            paneEl,
            () => s.viewer.container,
        );

        onCleanup(() => {
            detachWheel();
            destIndex.abort();
            props.onDispose?.(handle);
            sentOverlay?.dispose();
            sentOverlay = undefined;
            s.dispose();
            setSession(null);
        });
    });

    // 纸色变了就重画；刚打开时已经按当时的纸色画好，不必再画一遍
    let prevPaletteKey: string | null = null;
    createEffect(() => {
        const s = session();
        if (!s || !s.loaded()) return;
        const th = currentPdfTheme();
        const key = th ? `${th.background}|${th.foreground}` : "";
        if (prevPaletteKey === null) {
            prevPaletteKey = key;
            return;
        }
        if (key === prevPaletteKey) return;
        prevPaletteKey = key;
        s.applyTheme();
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

        // 容器宽度变化（分栏切换 / 拖分割条 / 侧栏展开 / 从隐藏切可见）时，对相对适配缩放模式重算适配宽度
        const isRelativeScale = (sv: string) =>
            sv === "page-width" || sv === "page-fit" || sv === "auto";
        const container = s.viewer.container;
        let lastWidth = container.clientWidth;
        let fitTimer: number | undefined;
        const reapplyFit = () => {
            const cur = session();
            if (!cur || cur.viewer.container !== container) return;
            if (!cur.loaded() || cur.numPages() <= 0) return;
            if ((cur.viewer as { pagesCount?: number }).pagesCount === 0)
                return;
            const sv = untrack(() => props.scaleValue) ?? "page-width";
            if (!isRelativeScale(sv)) return;
            cur.setScaleValue(sv);
        };

        const ro =
            typeof ResizeObserver === "function"
                ? new ResizeObserver(() => {
                      invalidateGeom();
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
                      if (!wasHidden && Math.abs(nextW - lastWidth) < 2) return;
                      lastWidth = nextW;
                      if (fitTimer !== undefined) {
                          window.clearTimeout(fitTimer);
                          fitTimer = undefined;
                      }
                      if (wasHidden) {
                          reapplyFit();
                          invalidateGeom();
                      } else {
                          fitTimer = window.setTimeout(() => {
                              fitTimer = undefined;
                              reapplyFit();
                          }, 80);
                      }
                  })
                : null;
        ro?.observe(container);

        onPaneScroll(container, () => props.onScroll?.());

        onCleanup(() => {
            for (const ev of [
                "scalechanging",
                "rotationchanging",
                "pagesinit",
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
                <div class="pdf-stage">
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
                </div>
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
                <FindBar
                    eventBus={() => session()?.eventBus}
                    open={findOpen()}
                    inputRef={(el) => (findInput = el)}
                    onClose={closeFind}
                />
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
