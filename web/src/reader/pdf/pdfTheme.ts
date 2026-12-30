/**
 * 给 PDF 换纸色：每一页先在一块看不见的画布上照原样画好，换完颜色再放到页面上。
 *
 * 不在画的过程中逐笔改颜色：那样遇到半透明、混合和渐变就会改错，而整页画好以后，这些都已经
 * 是算好的颜色了。
 */

import { RenderingCancelledException } from "pdfjs-dist";
import { untrack } from "solid-js";
import { currentPdfTheme } from "../../theme/palette";
import { Inks, type Paper } from "../../theme/inks";
import { easel, release, watch, type Cover } from "./pictures";

export { currentPdfTheme };

interface Rendering {
    readonly promise: Promise<void>;
    cancel(delay?: number): void;
}

interface Annotation {
    borderColor?: ArrayLike<number> | null;
}

export interface PdfPageRenderLike {
    render(params: {
        canvasContext?: CanvasRenderingContext2D;
        canvas?: HTMLCanvasElement;
        viewport?: { width: number; height: number };
        transform?: number[] | null;
        annotationMode?: number;
        background?: string;
        optionalContentConfigPromise?: Promise<unknown> | null;
    }): unknown;
    getAnnotations?(params?: { intent?: string }): Promise<Annotation[]>;
    [PATCHED]?: boolean;
}

const PATCHED = Symbol("texlate-render-patched");
/** 一次换这么多行 */
const BAND = 256;
/** 连着算这么多毫秒就让一让，滚动不能卡 */
const TURN = 10;

/** 照原样画的画布：放大一张图时可以看它原来的颜色 */
const printed = new WeakSet<HTMLCanvasElement>();

export function keepColours(canvas: HTMLCanvasElement, on: boolean): void {
    if (on) printed.add(canvas);
    else printed.delete(canvas);
}

/**
 * pdf.js 画半透明的组和蒙版时，另开的画布从这里拿。换纸色时要逐点读回来，画布放在内存里；
 * 不换时没有人读，留给显卡画，也不必记照片画在哪里。
 */
export class PdfCanvases {
    create(width: number, height: number) {
        const themed = !!untrack(currentPdfTheme);
        const context = easel(width, height, true, themed);
        if (themed) watch(context);
        return { canvas: context.canvas, context };
    }

    reset(entry: { canvas: HTMLCanvasElement }, width: number, height: number) {
        release(entry.canvas);
        entry.canvas.width = width;
        entry.canvas.height = height;
    }

    destroy(entry: {
        canvas: HTMLCanvasElement | null;
        context: CanvasRenderingContext2D | null;
    }): void {
        if (entry.canvas) release(entry.canvas);
        entry.canvas = entry.context = null;
    }
}

let latest: { key: string; inks: Inks } | null = null;

function inksFor(paper: Paper): Inks {
    const key = `${paper.background}|${paper.foreground}`;
    if (latest?.key !== key) latest = { key, inks: new Inks(paper) };
    return latest.inks;
}

export function patchPdfPage(page: PdfPageRenderLike) {
    if (page[PATCHED]) return;
    page[PATCHED] = true;
    recolourBorders(page);
    const render = page.render.bind(page);
    page.render = (params) => {
        const paper = untrack(currentPdfTheme);
        const target = params.canvas ?? params.canvasContext?.canvas;
        if (!paper || !target || printed.has(target)) return render(params);
        const shown = target.getContext("2d", { alpha: false });
        if (!shown) return render(params);
        const { width, height } = shown.canvas;
        // 画得久的页会先露出来，那时该是一张白纸的样子，不是一块黑。
        shown.fillStyle = paper.background;
        shown.fillRect(0, 0, width, height);
        const draft = easel(width, height, false);
        const cover = watch(draft);
        const task = render({
            ...params,
            canvas: draft.canvas,
            canvasContext: draft,
        }) as Rendering;
        return followedBy(task, async (check) => {
            try {
                await task.promise;
                await recolour({ draft, cover, shown }, inksFor(paper), check);
            } finally {
                release(draft.canvas);
            }
        });
    };
}

/** 链接外面的框是网页的边框，不在画布上，给出去之前就换好 */
function recolourBorders(page: PdfPageRenderLike) {
    const annotations = page.getAnnotations?.bind(page);
    if (!annotations) return;
    page.getAnnotations = async (params) => {
        const list = await annotations(params);
        const paper = untrack(currentPdfTheme);
        if (!paper) return list;
        return list.map((item) => {
            if (!item.borderColor) return item;
            const [r = 0, g = 0, b = 0] = Array.from(
                item.borderColor,
                (v) => v / 255,
            );
            const swapped = inksFor(paper).swap([r, g, b]);
            return {
                ...item,
                borderColor: swapped.map((v) => Math.round(v * 255)),
            };
        });
    };
}

/** 画完还有一步，做完才算完成。这一步中途取消，和 pdf.js 自己取消时报一样的错 */
function followedBy(
    task: Rendering,
    rest: (check: () => void) => Promise<void>,
): Rendering {
    const cancel = task.cancel.bind(task);
    let cancelled = false;
    const promise = rest(() => {
        if (cancelled) throw new RenderingCancelledException("cancelled");
    });
    // 没有人等的时候，取消不算出错。
    promise.catch(() => undefined);
    return Object.defineProperties(task, {
        promise: { value: promise },
        cancel: {
            value: (delay?: number) => {
                cancelled = true;
                cancel(delay);
            },
        },
    });
}

interface Drawn {
    draft: CanvasRenderingContext2D;
    cover: Cover;
    shown: CanvasRenderingContext2D;
}

async function recolour(
    { draft, cover, shown }: Drawn,
    inks: Inks,
    check: () => void,
): Promise<void> {
    const { width, height } = draft.canvas;
    let started = performance.now();
    for (let top = 0; top < height; top += BAND) {
        if (performance.now() - started > TURN) {
            await new Promise((resolve) => setTimeout(resolve));
            started = performance.now();
        }
        check();
        const rows = Math.min(BAND, height - top);
        const band = draft.getImageData(0, top, width, rows);
        inks.repaint(band, cover.rows(top, rows));
        shown.putImageData(band, 0, top);
    }
}

const DOC_PATCHED = Symbol("texlate-getpage-patched");

export interface PdfDocPatchLike {
    getPage(n: number): Promise<PdfPageRenderLike>;
    [DOC_PATCHED]?: boolean;
}

export function patchPdfDocument(doc: PdfDocPatchLike | null | undefined) {
    if (!doc || doc[DOC_PATCHED]) return;
    doc[DOC_PATCHED] = true;
    const origGetPage = doc.getPage.bind(doc);
    doc.getPage = async (n: number) => {
        const pg = await origGetPage(n);
        patchPdfPage(pg);
        return pg;
    };
}

interface PageViewLike {
    pdfPage?: PdfPageRenderLike;
    reset(opts?: Record<string, boolean>): void;
}

export interface PdfThemeTarget {
    document?: PdfDocPatchLike | null;
    viewer?: {
        _pages?: PageViewLike[];
        update(): void;
    } | null;
    onThemeChanged?(): void;
}

export function applyPdfTheme(target: PdfThemeTarget | null | undefined) {
    if (!target) return;
    patchPdfDocument(target.document);
    const viewer = target.viewer;
    if (viewer?._pages) {
        for (const pv of viewer._pages) {
            if (pv?.pdfPage) patchPdfPage(pv.pdfPage);
            pv?.reset?.({ keepTextLayer: true });
        }
        viewer.update();
    }
    target.onThemeChanged?.();
}
