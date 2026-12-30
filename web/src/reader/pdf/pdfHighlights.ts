// PDF 上的高亮怎么存、怎么放回去。画和改都是 PDF.js 的事；这里看着它的登记处，标一处存
// 一处，删一处去掉一处，下次打开再放回原来的页。译文换了一版时，按原来的字重新找位置。

import {
    AnnotationEditorType,
    type PDFDocumentProxy,
    type PDFPageProxy,
} from "pdfjs-dist";
import type { EventBus } from "pdfjs-dist/web/pdf_viewer.mjs";
import type { Highlight } from "../../api/client";
import type { DocId } from "../logic/alignment";
import {
    around,
    boxesOf,
    findQuote,
    readPage,
    squash,
    type Hit,
    type PageText,
} from "./textQuote";

/** 一篇论文的高亮存在哪里 */
export interface HighlightShelf {
    /** 存着的全部：两侧都在内，也包括旧版译文上的 */
    read(): Promise<Highlight[]>;
    /** 交上新标的和改过的，以及要删掉的编号；不必等它存完 */
    change(put: Highlight[], drop?: string[]): void;
}

/** PDF.js 写下来的一处高亮。手画的没有 `quadPoints`，轮廓也是另一种写法 */
interface Drawn {
    annotationType: number;
    pageIndex: number;
    rect: ArrayLike<number>;
    rotation: number;
    color: ArrayLike<number>;
    opacity: number;
    thickness: number;
    quadPoints?: ArrayLike<number> | null;
    outlines: number[][] | { outline: number[]; points: number[][] };
}

/** PDF.js 里正画着的一处批注，只列用到的 */
interface Editor {
    id: string;
    editorType: string;
    div: HTMLElement | null;
    serialize(): Drawn | null;
    onceAdded(focus: boolean): void;
    disable(): void;
    disableEditing(): void;
}

/** 登记处：页面上每加上、去掉一处批注都经过这两个方法 */
interface Registry {
    setValue(key: string, value: unknown): void;
    remove(key: string): void;
}

export interface MarkedPage {
    annotationEditorLayer?: {
        annotationEditorLayer?: {
            div: HTMLElement | null;
            pageIndex: number;
            deserialize(data: Drawn): Promise<Editor | null>;
            add(editor: Editor): void;
        } | null;
        show(): void;
    } | null;
}

/** 登记处里以这个打头的才会写进下载的 PDF */
const WAITING = "pdfjs_internal_editor_waiting_";
/** 字数加上前后文对得上的字数到这个数，才认定是原来那一处 */
const ENOUGH = 10;
const DEFAULT_WIDTH = 12;

const newName = () =>
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const trim = (n: number) => Math.round(n * 100) / 100;
const trimmed = (list: ArrayLike<number>) => Array.from(list, trim);

const hex = (color: ArrayLike<number>) =>
    `#${Array.from(color, (c) => c.toString(16).padStart(2, "0")).join("")}`;
const rgb = (color: string) =>
    [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16));

/** 四个数一行：左、下、右、上；PDF 里一行要写四个角 */
const quadsOf = (boxes: number[]) =>
    boxes.flatMap((left, i) => {
        if (i % 4) return [];
        const [bottom, right, top] = boxes.slice(i + 1, i + 4);
        return [left, top, right, top, left, bottom, right, bottom];
    });
const boxesFrom = (quads: ArrayLike<number>) =>
    Array.from(quads).flatMap((left, i) =>
        i % 8 ? [] : [left, quads[i + 5], quads[i + 2], quads[i + 1]].map(trim),
    );

/** 每行一个长方形 */
const outlineOf = (boxes: number[]) =>
    boxes.flatMap((left, i) => {
        if (i % 4) return [];
        const [bottom, right, top] = boxes.slice(i + 1, i + 4);
        return [[left, bottom, left, top, right, top, right, bottom]];
    });
const frameOf = (boxes: number[]) =>
    [0, 1, 2, 3].map((edge) => {
        const all = boxes.filter((_, i) => i % 4 === edge);
        return edge < 2 ? Math.min(...all) : Math.max(...all);
    });

function markOf(
    drawn: Drawn,
    about: Pick<Highlight, "id" | "side" | "version" | "text">,
): Highlight {
    const { outlines, quadPoints } = drawn;
    const mark = {
        ...about,
        page: drawn.pageIndex + 1,
        rect: trimmed(drawn.rect),
        rotation: drawn.rotation,
        color: hex(drawn.color),
    };
    if (Array.isArray(outlines))
        return {
            ...mark,
            outline: outlines.map(trimmed),
            boxes: boxesFrom(quadPoints ?? []),
        };
    return {
        ...mark,
        // 直线段用 NaN 标着，JSON 里写成 null
        outline: [
            outlines.outline.map((n) => (Number.isNaN(n) ? null : trim(n))),
        ],
        stroke: trimmed(outlines.points[0]),
        width: drawn.thickness,
    };
}

const drawnOf = (mark: Highlight): Drawn => {
    const rings = mark.outline.map((ring) => ring.map((n) => n ?? Number.NaN));
    return {
        annotationType: AnnotationEditorType.HIGHLIGHT,
        pageIndex: mark.page - 1,
        rect: mark.rect,
        rotation: mark.rotation ?? 0,
        color: rgb(mark.color),
        opacity: 1,
        thickness: mark.width ?? DEFAULT_WIDTH,
        quadPoints: mark.boxes && quadsOf(mark.boxes),
        outlines: mark.stroke
            ? { outline: rings[0], points: [mark.stroke] }
            : rings,
    };
};

/** 读屏软件念标住的那段字。不去掉这个记号，PDF.js 会换成它自带的英文说明 */
function sayWords(editor: Editor, text: string): void {
    if (!text) return;
    editor.div?.removeAttribute("data-l10n-id");
    editor.div?.setAttribute("aria-label", text);
    editor.div?.setAttribute("role", "mark");
}

/** 文件里本来就有的批注只看不改：改了没有地方存，下次打开又是原样 */
function leaveOwnNotes(doc: PDFDocumentProxy): void {
    const open = doc.getPage.bind(doc);
    const seen = new WeakSet<PDFPageProxy>();
    doc.getPage = async (n) => {
        const page = await open(n);
        if (seen.has(page)) return page;
        seen.add(page);
        const notes = page.getAnnotations.bind(page);
        page.getAnnotations = async (params) =>
            (await notes(params)).map((note: object) => ({
                ...note,
                isEditable: false,
            }));
        return page;
    };
}

/** 从第 `from` 页起由近到远 */
function* outward(from: number, pages: number) {
    for (let away = 0; away < pages; away++) {
        if (from + away <= pages) yield from + away;
        if (away && from - away >= 1) yield from - away;
    }
}

/** 在 `viewer.setDocument` 之前调用；返回的函数在关掉这份 PDF 之前调用 */
export function keepHighlights(on: {
    doc: PDFDocumentProxy;
    bus: EventBus;
    pages(): MarkedPage[];
    side: DocId;
    version: string;
    shelf: HighlightShelf;
    /** 这一份上现在有几处 */
    onCount(count: number): void;
    /** 换了一版译文之后，有几处找不到原来的字 */
    onLost(count: number): void;
    /** 存着的都放上去了 */
    onPlaced?(): void;
}): () => void {
    const { doc, bus, side, version, shelf } = on;
    const registry = doc.annotationStorage as unknown as Registry;
    const enter = registry.setValue.bind(registry);
    const strike = registry.remove.bind(registry);
    /** 现在有的，按存档里的编号 */
    const marks = new Map<string, Highlight>();
    /** PDF.js 的编号对应存档里的哪一处；删掉之后也留着，撤销时认得出还是它 */
    const names = new Map<string, string>();
    /** 所在的页还没画出来的 */
    const waiting = new Set<string>();
    let closed = false;

    const textOf = async (n: number): Promise<PageText> => {
        const page = await doc.getPage(n);
        // 选中文字得到的是没有整理过的字，这里取的要和它一致
        return readPage(
            await page.getTextContent({ disableNormalization: true }),
        );
    };

    /** 记下前后的字，换了一版译文之后靠它们分清是哪一处。要读整页文字，先存下再补 */
    const describe = async (mark: Highlight) => {
        const page = await textOf(mark.page);
        const length = squash(mark.text ?? "").length;
        const away = ({ at }: Hit) => {
            const [left, , , top] = boxesOf(page, at, 1);
            return Math.abs(left - mark.rect[0]) + Math.abs(top - mark.rect[3]);
        };
        const [hit] = findQuote(page, {
            text: mark.text ?? "",
            before: "",
            after: "",
        }).sort((one, two) => away(one) - away(two));
        if (!hit || marks.get(mark.id) !== mark) return;
        const full = { ...mark, ...around(page, hit.at, length) };
        marks.set(mark.id, full);
        shelf.change([full]);
    };

    registry.setValue = (key, value) => {
        enter(key, value);
        const editor = value as Editor;
        if (closed || editor.editorType !== "highlight") return;
        const id = names.get(key) ?? newName();
        const drawn = marks.has(id) ? null : editor.serialize();
        if (!drawn) return;
        names.set(key, id);
        const text = editor.div?.getAttribute("aria-label") ?? "";
        sayWords(editor, text);
        const mark = markOf(drawn, { id, side, version, text });
        marks.set(id, mark);
        on.onCount(marks.size);
        shelf.change([mark]);
        if (text) void describe(mark).catch(() => undefined);
    };
    registry.remove = (key) => {
        strike(key);
        const id = names.get(key);
        if (closed || id === undefined || !marks.delete(id)) return;
        on.onCount(marks.size);
        shelf.change([], [id]);
    };

    /** 一页的批注层好了，把等在那里的交给它画 */
    const settle = async (view: MarkedPage | undefined) => {
        const builder = view?.annotationEditorLayer;
        const layer = builder?.annotationEditorLayer;
        if (!builder || !layer?.div) return;
        for (const id of [...waiting]) {
            const mark = marks.get(id);
            if (mark?.page !== layer.pageIndex + 1) continue;
            waiting.delete(id);
            const editor = await layer.deserialize(drawnOf(mark));
            if (closed) return;
            if (!editor || !layer.div) {
                waiting.add(id); // 这一页又收起来了，下次再放
                continue;
            }
            // 不是刚标上去的：不抢焦点，也不算一步可以撤销的操作
            editor.onceAdded = () => undefined;
            names.set(editor.id, id);
            strike(WAITING + id);
            layer.add(editor);
            if (layer.div.classList.contains("nonEditing")) {
                // 没在批注：Tab 不停在它上面，也不挡着下面的字和链接
                editor.disable();
                editor.disableEditing();
            }
            sayWords(editor, mark.text ?? "");
            builder.show();
        }
    };
    const onLayer = (e: { source?: MarkedPage }) => void settle(e.source);

    const place = (list: Highlight[]) => {
        for (const mark of list) {
            if (marks.has(mark.id)) continue;
            marks.set(mark.id, mark);
            waiting.add(mark.id);
            // 先占着位：那一页还没画出来就下载，也带得上
            enter(WAITING + mark.id, drawnOf(mark));
        }
        on.onCount(marks.size);
        for (const view of on.pages()) void settle(view);
    };

    /** 旧版上的一处在这一版里的位置；找不到原来的字时没有 */
    const relocate = async (
        mark: Highlight,
        read: (n: number) => Promise<PageText>,
    ): Promise<Highlight | undefined> => {
        const { text = "", before = "", after = "", lost: _, ...rest } = mark;
        const length = squash(text).length;
        if (!length) return undefined; // 手画的没有字可认
        const all = squash(before).length + squash(after).length;
        let best: { hit: Hit; text: PageText; page: number } | undefined;
        for (const page of outward(mark.page, doc.numPages)) {
            const said = await read(page);
            for (const hit of findQuote(said, { text, before, after }))
                if (!best || hit.agree > best.hit.agree)
                    best = { hit, text: said, page };
            if (best?.hit.agree === all) break;
        }
        // 只有两三个字、前后又对不上，多半是别处的同一个词
        if (!best || length + best.hit.agree < ENOUGH) return undefined;
        const boxes = boxesOf(best.text, best.hit.at, length).map(trim);
        return {
            ...rest,
            text,
            before,
            after,
            version,
            page: best.page,
            rect: frameOf(boxes),
            boxes,
            outline: outlineOf(boxes),
        };
    };

    const load = async () => {
        const kept = (await shelf.read()).filter((mark) => mark.side === side);
        if (closed) return;
        place(kept.filter((mark) => mark.version === version));
        const older = kept.filter(
            (mark) => mark.version !== version && mark.lost !== version,
        );
        if (!older.length) return;
        const pages = new Map<number, Promise<PageText>>();
        const read = (n: number) => {
            const page = pages.get(n) ?? textOf(n);
            pages.set(n, page);
            return page;
        };
        const now = await Promise.all(
            older.map(async (mark) => (await relocate(mark, read)) ?? mark),
        );
        if (closed) return;
        const lost = now.filter((mark) => mark.version !== version);
        shelf.change(
            now.map((mark) =>
                lost.includes(mark) ? { ...mark, lost: version } : mark,
            ),
        );
        place(now.filter((mark) => mark.version === version));
        if (lost.length) on.onLost(lost.length);
    };

    leaveOwnNotes(doc);
    bus.on("annotationeditorlayerrendered", onLayer);
    // 半路关掉了这份 PDF，后面的字就读不到了；下次打开再找
    void load()
        .catch(() => undefined)
        .then(on.onPlaced);

    return () => {
        closed = true;
        bus.off("annotationeditorlayerrendered", onLayer);
    };
}
