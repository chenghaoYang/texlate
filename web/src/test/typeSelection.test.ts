// @vitest-environment jsdom
// 选中的底色按行画成整条，不照浏览器那样一个盒子一块。

import { createRoot } from "solid-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
    linesOf,
    paintSelection,
    type Band,
    type Piece,
} from "../typography/selection";

const PITCH = 32;
/** 第 `line` 行里的一截，正文的字高 24 */
const text = (line: number, left: number, right: number): Piece => ({
    top: line * PITCH + 4,
    bottom: line * PITCH + 28,
    left,
    right,
});
const plain = (bands: Band[]) =>
    bands.map(({ top, bottom, left, right }) => [top, bottom, left, right]);

it("一行里的文字、公式、脚注号连成一条，高低照文字", () => {
    const line = [
        text(0, 10, 100),
        { top: 0, bottom: 25, left: 103, right: 160, math: true },
        { top: 3, bottom: 14, left: 160, right: 166 },
        text(0, 166, 300),
    ];
    expect(plain(linesOf(line, PITCH))).toEqual([[0, 32, 10, 300]]);
    // 从脚注号选起也一样高
    expect(plain(linesOf(line.slice(2), PITCH))).toEqual([[0, 32, 160, 300]]);
});

it("换了行另起一条，上下接着；有大公式的一行也不空出一截", () => {
    const three = [text(0, 60, 300), text(1, 0, 300), text(2, 0, 80)];
    expect(plain(linesOf(three, PITCH))).toEqual([
        [0, 32, 60, 300],
        [32, 64, 0, 300],
        [64, 96, 0, 80],
    ]);
    const lower = { ...text(1, 0, 90) };
    lower.top += 14;
    lower.bottom += 14;
    const tall = [text(0, 0, 300), lower];
    expect(plain(linesOf(tall, PITCH))[1]).toEqual([32, 78, 0, 90]);
});

// ---------- 从页面上量 ----------

/** 每个元素量出来的位置写在它的 `data-at` 里：上 下 左 右 */
const rectOf = (box: Element | null): DOMRect => {
    const at = box?.closest("[data-at]")?.getAttribute("data-at") ?? "0 0 0 0";
    const [top, bottom, left, right] = at.split(" ").map(Number);
    return { top, bottom, left, right, width: right - left } as DOMRect;
};
beforeEach(() => {
    vi.stubGlobal(
        "ResizeObserver",
        class {
            observe() {}
            disconnect() {}
        },
    );
    vi.stubGlobal("requestAnimationFrame", (draw: () => void) => {
        draw();
        return 0;
    });
    Element.prototype.checkVisibility = function () {
        return !this.matches("[hidden]");
    };
    Element.prototype.getBoundingClientRect = function () {
        return rectOf(this);
    };
    Element.prototype.getClientRects = function () {
        return [rectOf(this)] as unknown as DOMRectList;
    };
    Range.prototype.getClientRects = function () {
        const { startContainer, collapsed } = this;
        return (collapsed
            ? []
            : [rectOf(startContainer.parentElement)]) as unknown as DOMRectList;
    };
});
afterEach(() => {
    vi.unstubAllGlobals();
    document.body.replaceChildren();
});

it("公式选到一部分就整个涂上，表格和藏着的不涂，取消之后擦掉", () => {
    document.body.innerHTML = `
        <div id="scroller" data-at="0 600 0 700"><article data-at="0 900 0 700">
            <p data-at="0 32 0 300" style="line-height: 32px"
                ><b data-at="4 28 0 60">文字</b><span
                class="katex" data-at="2 26 62 140"><span
                class="katex-mathml">x+y</span><span
                class="katex-html"><i>x</i><i>+y</i></span></span></p>
            <p hidden data-at="40 64 0 90">收起来的</p>
            <table><tbody><tr><td data-at="70 94 0 90">1.5</td></tr></tbody></table>
            <p data-at="96 128 0 300" style="line-height: 32px"
                ><b data-at="100 124 0 60">结尾</b></p>
        </article></div>`;
    const scroller = document.querySelector<HTMLElement>("#scroller")!;
    const page = document.querySelector("article")!;
    const close = createRoot((dispose) => {
        paintSelection(
            () => scroller,
            () => page,
        );
        return dispose;
    });
    const strips = () =>
        [...page.querySelectorAll<HTMLElement>(".ty-picked > i")].map(
            ({ style }) => [style.top, style.height, style.left, style.width],
        );
    const pick = (from: Node, start: number, to: Node, end: number) => {
        getSelection()!.setBaseAndExtent(from, start, to, end);
        document.dispatchEvent(new Event("selectionchange"));
    };
    const words = page.querySelector("b")!.firstChild!;
    const [first, second] = page.querySelectorAll("p > .katex i");
    // 只碰到公式里藏着的那一份，不算选中
    pick(words, 0, page.querySelector(".katex-mathml")!.firstChild!, 1);
    expect(strips()).toEqual([["0px", "32px", "0px", "60px"]]);
    pick(words, 0, first.firstChild!, 1);
    expect(strips()).toEqual([["0px", "32px", "0px", "140px"]]);
    pick(second.firstChild!, 0, page.querySelector("p:last-child b")!, 1);
    expect(strips()).toEqual([
        ["-2px", "32px", "62px", "78px"],
        ["96px", "32px", "0px", "60px"],
    ]);
    pick(words, 1, words, 1);
    expect(strips()).toEqual([]);
    close();
});
