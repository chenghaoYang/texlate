// 真的 PDF.js 放进 jsdom：现做一份只有文字的 PDF，再替浏览器算出窗格、每一页和
// 每一行字在哪里。翻页、查找、捏合这些要两边配合的事，因此能从头到尾走一遍。
// jsdom 没有的几样在引入时就装好，用它的测试文件各自独立运行，不用还原。

import { createCanvas, DOMMatrix, ImageData, Path2D } from "@napi-rs/canvas";

/** 一页的大小，单位是点；`FIRST` 是第一行的基线，往下每隔 `STEP` 一行 */
const PAGE = { width: 612, height: 792 };
const LEFT = 72;
const FIRST = 80;
const STEP = 60;
const FONT = 10;
/** 窗口，单位是像素。两栏平分宽度 */
const WINDOW = { width: 1200, height: 750 };
const GAP = 10;

/** 每页几行字的一份 PDF，只能是 ASCII */
export function makePdf(pages: readonly (readonly string[])[]): Uint8Array {
    const contents = pages.map((lines) =>
        lines
            .map((line, i) => {
                const y = PAGE.height - FIRST - i * STEP;
                const text = line.replace(/[\\()]/g, "\\$&");
                return `BT /F1 ${FONT} Tf ${LEFT} ${y} Td (${text}) Tj ET`;
            })
            .join("\n"),
    );
    const at = (i: number) => 4 + i * 2;
    const objects = [
        "<</Type/Catalog/Pages 2 0 R>>",
        `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${at(i)} 0 R`).join(" ")}]>>`,
        "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
        ...contents.flatMap((body, i) => [
            `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${PAGE.width} ${PAGE.height}]/Resources<</Font<</F1 3 0 R>>>>/Contents ${at(i) + 1} 0 R>>`,
            `<</Length ${body.length}>>stream\n${body}\nendstream`,
        ]),
    ];
    let file = "%PDF-1.7\n";
    const starts = objects.map((body, i) => {
        const start = file.length;
        file += `${i + 1} 0 obj\n${body}\nendobj\n`;
        return start;
    });
    const table = file.length;
    const rows = starts.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`);
    file +=
        `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${rows.join("")}` +
        `trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${table}\n%%EOF`;
    return new TextEncoder().encode(file);
}

/** 第几行占的地方，写法与句子对照表一致：页码，再是左上右下的万分数 */
export const lineRect = (page: number, line: number) => {
    const y = FIRST + line * STEP;
    const part = (n: number, all: number) => Math.round((n / all) * 10_000);
    return [
        page,
        part(LEFT, PAGE.width),
        part(y - FONT, PAGE.height),
        part(LEFT + 300, PAGE.width),
        part(y + 3, PAGE.height),
    ];
};

/** PDF 文件的应答。经过 Response 的字节不是 jsdom 的 Uint8Array，PDF.js 不认，所以直接给 */
export function pdfResponse(bytes: Uint8Array): Response {
    const response = new Response(null, {
        headers: {
            "content-type": "application/pdf",
            "content-length": String(bytes.length),
        },
    });
    const body = new ReadableStream({
        start(controller) {
            controller.enqueue(new Uint8Array(bytes));
            controller.close();
        },
    });
    return Object.defineProperty(response, "body", { value: body });
}

// ---------------------------------------------------------------- 版面

const isPane = (el: Element) => el.classList.contains("pdf-container");
const isPage = (el: Element) =>
    el.classList.contains("page") && !!el.closest(".pdfViewer");
const paneOf = (el: Element) => el.closest(".pdf-container")!;
const pagesIn = (pane: Element) => [
    ...pane.querySelectorAll<HTMLElement>(".pdfViewer > .page"),
];
/** PDF.js 定的缩放，写在容器的变量里 */
const scaleIn = (pane: Element) =>
    Number(
        pane
            .querySelector<HTMLElement>(".pdfViewer")
            ?.style.getPropertyValue("--scale-factor"),
    ) || 1;
const pageHeight = (pane: Element) => Math.floor(PAGE.height * scaleIn(pane));
const pageWidth = (pane: Element) => Math.floor(PAGE.width * scaleIn(pane));

function paneBox(pane: Element): DOMRect {
    const slot = pane.closest<HTMLElement>(".pane-slot");
    const shown = [
        ...(slot?.parentElement?.querySelectorAll<HTMLElement>(
            ":scope > .pane-slot",
        ) ?? []),
    ].filter((one) => one.style.display !== "none");
    const at = slot ? shown.indexOf(slot) : -1;
    if (at < 0) return new DOMRect();
    const width = Math.floor(WINDOW.width / shown.length);
    return new DOMRect(at * width, 0, width, WINDOW.height);
}

const tops = new WeakMap<Element, number>();
const lefts = new WeakMap<Element, number>();
const farthest = {
    top: (pane: Element) =>
        Math.max(
            0,
            GAP +
                pagesIn(pane).length * (pageHeight(pane) + GAP) -
                paneBox(pane).height,
        ),
    left: (pane: Element) => Math.max(0, pageWidth(pane) - paneBox(pane).width),
};

function boxOf(el: Element): DOMRect | undefined {
    if (isPane(el)) return paneBox(el);
    if (isPage(el)) {
        const pane = paneOf(el);
        const { left, width } = paneBox(pane);
        const wide = pageWidth(pane);
        const at = pagesIn(pane).indexOf(el as HTMLElement);
        return new DOMRect(
            left + Math.max(0, (width - wide) / 2) - pane.scrollLeft,
            GAP + at * (pageHeight(pane) + GAP) - pane.scrollTop,
            wide,
            pageHeight(pane),
        );
    }
    const page = el.closest(".pdfViewer > .page");
    const line = el.closest<HTMLElement>(".textLayer > span");
    if (!page) return undefined;
    const outer = page.getBoundingClientRect();
    if (!line) return outer;
    const size = FONT * scaleIn(paneOf(page));
    return new DOMRect(
        outer.left + (parseFloat(line.style.left) / 100) * outer.width,
        outer.top + (parseFloat(line.style.top) / 100) * outer.height,
        (line.textContent.length * size) / 2,
        size,
    );
}

/** 只改 PDF 的那几层，别的元素还是 jsdom 的 0 */
function measure(
    on: object,
    name: string,
    mine: (el: HTMLElement) => number | undefined,
    set?: (el: HTMLElement, value: number) => void,
): void {
    const own = Object.getOwnPropertyDescriptor(on, name);
    Object.defineProperty(on, name, {
        configurable: true,
        get(this: HTMLElement) {
            return mine(this) ?? (own?.get?.call(this) as number) ?? 0;
        },
        set(this: HTMLElement, value: number) {
            if (set && isPane(this)) set(this, value);
            else own?.set?.call(this, value);
        },
    });
}

const paper = <T>(el: HTMLElement, value: (el: HTMLElement) => T) =>
    isPane(el) || isPage(el) ? value(el) : undefined;
const scroller = (
    kept: WeakMap<Element, number>,
    most: (pane: Element) => number,
) => ({
    get: (el: HTMLElement) =>
        isPane(el) ? Math.min(kept.get(el) ?? 0, most(el)) : undefined,
    set: (el: HTMLElement, value: number) => {
        const next = Math.min(Math.max(0, value), most(el));
        if (next === (kept.get(el) ?? 0)) return;
        kept.set(el, next);
        setTimeout(() => el.dispatchEvent(new Event("scroll")));
    },
});
const down = scroller(tops, farthest.top);
const across = scroller(lefts, farthest.left);

for (const [name, side] of [
    ["Width", "width"],
    ["Height", "height"],
] as const) {
    const box = (el: HTMLElement) => paper(el, (one) => boxOf(one)![side]);
    measure(HTMLElement.prototype, `offset${name}`, box);
    measure(Element.prototype, `client${name}`, box);
}
measure(HTMLElement.prototype, "offsetTop", (el) =>
    isPage(el)
        ? el.getBoundingClientRect().top + paneOf(el).scrollTop
        : undefined,
);
measure(HTMLElement.prototype, "offsetLeft", (el) =>
    isPage(el)
        ? el.getBoundingClientRect().left -
          paneBox(paneOf(el)).left +
          paneOf(el).scrollLeft
        : undefined,
);
measure(Element.prototype, "scrollHeight", (el) =>
    isPane(el) ? farthest.top(el) + paneBox(el).height : undefined,
);
measure(Element.prototype, "scrollWidth", (el) =>
    isPane(el) ? farthest.left(el) + paneBox(el).width : undefined,
);
measure(Element.prototype, "scrollTop", down.get, down.set);
measure(Element.prototype, "scrollLeft", across.get, across.set);
Object.defineProperty(HTMLElement.prototype, "offsetParent", {
    configurable: true,
    get(this: HTMLElement) {
        if (isPage(this))
            return paneBox(paneOf(this)).width ? paneOf(this) : null;
        return this.parentElement;
    },
});

const plainRect = Element.prototype.getBoundingClientRect;
Element.prototype.getBoundingClientRect = function (this: Element) {
    return boxOf(this) ?? plainRect.call(this);
};
Element.prototype.scrollTo = function (this: Element, to?: unknown) {
    const { top, left } = to as ScrollToOptions;
    if (top !== undefined) this.scrollTop = top;
    if (left !== undefined) this.scrollLeft = left;
};
Element.prototype.scrollIntoView = () => {};

/** 选中的几个字，按所在那一行的宽度均分 */
const rangeBox = (range: Range) => {
    const { startContainer: node, startOffset, endOffset } = range;
    const line = node instanceof Element ? node : node.parentElement!;
    const box = line.getBoundingClientRect();
    const letter = box.width / (node.textContent?.length || 1);
    return new DOMRect(
        box.left + letter * startOffset,
        box.top,
        letter * (endOffset - startOffset),
        box.height,
    );
};
Range.prototype.getBoundingClientRect = function (this: Range) {
    return rangeBox(this);
};
Range.prototype.getClientRects = function (this: Range) {
    return [rangeBox(this)] as unknown as DOMRectList;
};

/** 尺寸变了才告诉别人；这里只在开始观察时报一次 */
globalThis.ResizeObserver = class {
    constructor(private readonly tell: ResizeObserverCallback) {}
    observe(target: Element) {
        const contentRect = target.getBoundingClientRect();
        const { width: inlineSize, height: blockSize } = contentRect;
        const size = [{ inlineSize, blockSize }];
        const entry = {
            target,
            contentRect,
            borderBoxSize: size,
            contentBoxSize: size,
            devicePixelContentBoxSize: size,
        };
        queueMicrotask(() => this.tell([entry], this));
    }
    unobserve() {}
    disconnect() {}
};

// ---------------------------------------------------------------- 画布与其他

Object.assign(globalThis, { DOMMatrix, ImageData, Path2D });
/** 页面上的画布只要画得下去，画成什么样由 pdfRecolour 等几个文件核对 */
const drawn = new WeakMap<HTMLCanvasElement, object>();
HTMLCanvasElement.prototype.getContext = function (
    this: HTMLCanvasElement,
    kind: string,
) {
    if (kind !== "2d") return null;
    const kept = drawn.get(this);
    if (kept) return kept;
    const context = createCanvas(16, 16).getContext("2d");
    Object.defineProperty(context, "canvas", { value: this });
    context.drawImage = () => {};
    context.putImageData = () => {};
    context.getImageData = (_x: number, _y: number, w: number, h: number) =>
        new ImageData(w, h);
    drawn.set(this, context);
    return context;
} as typeof HTMLCanvasElement.prototype.getContext;

document.elementFromPoint = () => null;
document.elementsFromPoint = () => [];
Object.defineProperty(document, "fonts", {
    configurable: true,
    value: Object.assign(new EventTarget(), {
        ready: Promise.resolve(),
        add: () => {},
        delete: () => true,
        load: () => Promise.resolve([]),
        check: () => true,
    }),
});
// PDF.js 看见这几个字就当自己在 Node 里，去读本机的文件
Object.defineProperty(process, "toString", {
    configurable: true,
    value: () => "[object browser]",
});
// 真的浏览器里窗格是绝对定位的，PDF.js 会检查
document.head.append(
    Object.assign(document.createElement("style"), {
        textContent: ".pdf-container { position: absolute }",
    }),
);
