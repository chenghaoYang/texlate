// 放大看一张图：指针在图上停稳就露出一个放大按钮，双击图也行。
//
// 图在哪里从 PDF.js 画过的步骤里找，找过的记着。滚动、选字和开着卡片时不去找，也不露按钮。

import { createSignal } from "solid-js";
import type { LightboxPdfPage } from "../panes/FigureLightbox";
import {
    detectPageFigures,
    readCachedFigures,
    type FigBox,
} from "./pdfFigureDetect";
import type { PdfSession } from "./pdfSession";

const SCROLL_IDLE_MS = 200;
const HOVER_REST_MS = 250;
/** 双击是明确要看，页面再复杂也找一找，但不能卡住 */
const DBLCLICK_LIMITS = { allowFetch: true, maxOps: 150_000, maxMs: 20 };
/** 按钮的边长，与 panes.css 里的一致 */
const ZOOM_BTN = 26;
const PAD = 8;
const HOVER_IGNORE = "a, button, input, textarea, select, .reader-pop";
const DBLCLICK_IGNORE =
    ".textLayer span, a, button, input, .annotationLayer, .reader-pop";

export interface OpenFigure {
    pdfPage: LightboxPdfPage;
    box: FigBox;
    pageNum: number;
}

export interface HoverFigure extends OpenFigure {
    /** 按钮在页面区里的位置 */
    top: number;
    left: number;
}

/** 几张图叠着时取最小的那一张 */
function hitFigureBox(
    boxes: readonly FigBox[],
    fx: number,
    fy: number,
): FigBox | null {
    let best: FigBox | null = null;
    let bestArea = Infinity;
    for (const box of boxes) {
        if (fx < box.x0 || fx > box.x1 || fy < box.y0 || fy > box.y1) continue;
        const area = (box.x1 - box.x0) * (box.y1 - box.y0);
        if (area >= bestArea) continue;
        best = box;
        bestArea = area;
    }
    return best;
}

/** 按钮放在图的右上角；图伸出窗口时跟着留在窗口里。整张图都看不见时没有 */
function placeButton(
    stage: DOMRect,
    page: DOMRect,
    box: FigBox,
): { top: number; left: number } | null {
    const x = page.left - stage.left;
    const y = page.top - stage.top;
    const left = x + box.x0 * page.width;
    const right = x + box.x1 * page.width;
    const top = y + box.y0 * page.height;
    const bottom = y + box.y1 * page.height;
    const seen =
        bottom >= PAD &&
        top <= stage.height - PAD &&
        right >= PAD &&
        left <= stage.width - PAD;
    if (!seen) return null;
    const within = (at: number, size: number) =>
        Math.min(Math.max(PAD, at), Math.max(PAD, size - ZOOM_BTN - PAD));
    return {
        left: within(Math.max(left + PAD, right - ZOOM_BTN - PAD), stage.width),
        top: within(top + PAD, stage.height),
    };
}

interface Spot {
    x: number;
    y: number;
    pageEl: HTMLElement;
    pageNum: number;
    pdfPage: LightboxPdfPage;
}

export function createFigureZoom(deps: {
    /** 开着卡片时不露按钮 */
    busy(): boolean;
}) {
    const [hover, setHover] = createSignal<HoverFigure | null>(null);
    const [opened, setOpened] = createSignal<OpenFigure | null>(null);
    let forget = () => {
        setHover(null);
    };

    /** 接上一份打开的 PDF，返回撤下的办法 */
    const attach = (
        stage: HTMLElement,
        container: HTMLElement,
        session: PdfSession,
    ): (() => void) => {
        let gone = false;
        let scrolling = false;
        let scrollTimer = 0;
        let restTimer = 0;
        let moveFrame = 0;
        let lastMove: PointerEvent | null = null;
        let last: Spot | null = null;

        const selecting = () => {
            const sel = container.ownerDocument.getSelection();
            return !!sel && !sel.isCollapsed;
        };
        const quiet = () =>
            !gone &&
            !scrolling &&
            opened() === null &&
            !selecting() &&
            !deps.busy();

        /** 指针在哪一页上；不在页面上，或这一页还没画，为空 */
        const spotAt = (e: MouseEvent): Spot | null => {
            const pageEl =
                e.target instanceof Element
                    ? e.target.closest<HTMLElement>("[data-page-number]")
                    : null;
            if (!pageEl || !container.contains(pageEl)) return null;
            const pageNum = Number(pageEl.getAttribute("data-page-number"));
            const pdfPage = session.pageViews()[pageNum - 1]
                ?.pdfPage as unknown as LightboxPdfPage | undefined;
            return pdfPage
                ? { x: e.clientX, y: e.clientY, pageEl, pageNum, pdfPage }
                : null;
        };
        const figureAt = (
            { x, y, pageEl }: Spot,
            boxes: readonly FigBox[],
        ): FigBox | null => {
            const page = pageEl.getBoundingClientRect();
            if (!(page.width > 0) || !(page.height > 0)) return null;
            return hitFigureBox(
                boxes,
                (x - page.left) / page.width,
                (y - page.top) / page.height,
            );
        };
        const show = (spot: Spot, boxes: readonly FigBox[]) => {
            const { pdfPage, pageNum, pageEl } = spot;
            const box = pageEl.isConnected ? figureAt(spot, boxes) : null;
            const at = box
                ? placeButton(
                      stage.getBoundingClientRect(),
                      pageEl.getBoundingClientRect(),
                      box,
                  )
                : null;
            setHover(box && at && { pdfPage, pageNum, box, ...at });
        };

        const stopWaiting = () => {
            if (moveFrame) window.cancelAnimationFrame(moveFrame);
            moveFrame = 0;
            lastMove = null;
            window.clearTimeout(restTimer);
            restTimer = 0;
        };
        const clear = () => {
            stopWaiting();
            last = null;
            setHover(null);
        };

        const follow = (e: PointerEvent) => {
            const target = e.target instanceof Element ? e.target : null;
            if (target?.closest(".fig-zoom-btn")) return;
            const spot =
                quiet() && !target?.closest(HOVER_IGNORE) ? spotAt(e) : null;
            if (!spot) return clear();
            last = spot;
            const known = readCachedFigures(spot.pdfPage);
            stopWaiting();
            if (known !== null) return show(spot, known);
            setHover(null);
            restTimer = window.setTimeout(() => {
                restTimer = 0;
                const still = () => quiet() && last?.pageNum === spot.pageNum;
                if (!still()) return;
                void detectPageFigures(spot.pdfPage).then((boxes) => {
                    if (still()) show(last!, boxes);
                });
            }, HOVER_REST_MS);
        };

        const onMove = (e: PointerEvent) => {
            lastMove = e;
            if (moveFrame) return;
            moveFrame = window.requestAnimationFrame(() => {
                moveFrame = 0;
                const latest = lastMove;
                lastMove = null;
                if (!gone && latest) follow(latest);
            });
        };

        const onScroll = () => {
            scrolling = true;
            stopWaiting();
            setHover(null);
            window.clearTimeout(scrollTimer);
            scrollTimer = window.setTimeout(() => {
                scrolling = false;
            }, SCROLL_IDLE_MS);
        };

        const onDblClick = (e: MouseEvent) => {
            const plain = !(e.ctrlKey || e.metaKey || e.altKey || e.shiftKey);
            if (e.button !== 0 || !plain || selecting() || deps.busy()) return;
            const target = e.target instanceof Element ? e.target : null;
            if (!target || target.closest(DBLCLICK_IGNORE)) return;
            const spot = spotAt(e);
            if (!spot) return;
            const { pdfPage, pageNum } = spot;
            void detectPageFigures(pdfPage, DBLCLICK_LIMITS).then((boxes) => {
                const box = gone ? null : figureAt(spot, boxes);
                if (!box) return;
                setHover(null);
                setOpened({ pdfPage, box, pageNum });
            });
        };

        container.addEventListener("scroll", onScroll, { passive: true });
        stage.addEventListener("pointermove", onMove);
        stage.addEventListener("pointerleave", clear);
        container.addEventListener("dblclick", onDblClick);
        session.eventBus.on("scalechanging", clear);
        session.eventBus.on("rotationchanging", clear);
        forget = clear;

        return () => {
            gone = true;
            clear();
            window.clearTimeout(scrollTimer);
            container.removeEventListener("scroll", onScroll);
            stage.removeEventListener("pointermove", onMove);
            stage.removeEventListener("pointerleave", clear);
            container.removeEventListener("dblclick", onDblClick);
            session.eventBus.off("scalechanging", clear);
            session.eventBus.off("rotationchanging", clear);
            setOpened(null);
        };
    };

    return {
        hover,
        opened,
        attach,
        /** 点了放大按钮 */
        open: ({ pdfPage, box, pageNum }: OpenFigure) => {
            setHover(null);
            setOpened({ pdfPage, box, pageNum });
        },
        close: () => setOpened(null),
        /** 收起按钮，等着的也不再等 */
        clear: () => forget(),
    };
}
