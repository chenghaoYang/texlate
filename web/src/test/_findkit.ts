// 查找用例共用的假版面：jsdom 不排版，也没有系统的高亮。这里让正文里每个文字节点各占一行，
// 从上到下排开，跟着滚动区移动；高亮只记下画了哪几处。

import { vi } from "vitest";

export const LINE = 40;
export const WINDOW = 600;

const linesOf = (scroller: Element): Node[] => {
    const walker = document.createTreeWalker(scroller, NodeFilter.SHOW_TEXT);
    const lines: Node[] = [];
    while (walker.nextNode()) lines.push(walker.currentNode);
    return lines;
};

/** 须在 `vi.restoreAllMocks` 之前装好；`scroller` 每次都现找，页面可以后来才有 */
export function stubLines(scroller: () => Element): void {
    const boxOf = (node: Node | null) => {
        const at = node ? linesOf(scroller()).indexOf(node) : -1;
        return new DOMRect(
            100,
            at * LINE - scroller().scrollTop,
            200,
            LINE / 2,
        );
    };
    const range = Range.prototype as Partial<Range>;
    range.getBoundingClientRect = function (this: Range) {
        return boxOf(this.startContainer);
    };
    range.getClientRects = function (this: Range) {
        return [boxOf(this.startContainer)] as unknown as DOMRectList;
    };
    const element = Element.prototype as Partial<Element>;
    element.scrollTo = function (this: Element, to?: unknown) {
        this.scrollTop = (to as ScrollToOptions).top ?? 0;
    };
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
        function (this: Element) {
            if (this === scroller()) return new DOMRect(0, 0, 800, WINDOW);
            return boxOf(
                document
                    .createTreeWalker(this, NodeFilter.SHOW_TEXT)
                    .nextNode(),
            );
        },
    );
}
export function dropLines(): void {
    const range = Range.prototype as Partial<Range>;
    delete range.getBoundingClientRect;
    delete range.getClientRects;
    delete (Element.prototype as Partial<Element>).scrollTo;
}

/** 装上假的高亮接口，返回画着的几处；没画过时是空的 */
export function stubHighlights() {
    const registry = new Map<string, Set<Range>>();
    vi.stubGlobal(
        "Highlight",
        class extends Set<Range> {
            priority = 0;
            constructor(...ranges: Range[]) {
                super(ranges);
            }
        },
    );
    vi.stubGlobal("CSS", { highlights: registry });
    const shown = (name: string) => [...(registry.get(name) ?? [])];
    return {
        registry,
        all: () => shown("read-find"),
        now: () => shown("read-find-now").at(0),
    };
}
