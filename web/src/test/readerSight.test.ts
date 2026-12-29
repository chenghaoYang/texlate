// @vitest-environment jsdom
// 工具栏盖在纸面上时，跳到一处或翻一屏，要看的那一行停在工具栏下面。

import { afterEach, beforeEach, expect, it } from "vitest";
import { bringToTop, INSET, sightOf } from "../reader/logic/sight";
import { turn } from "../reader/reading/paging";

const BAR = 52;
const LINE = 36;
let scroller: HTMLElement;

/** 正文里 y 处的一行，随滚动一起移动 */
const lineAt = (y: number) => {
    const line = scroller.appendChild(document.createElement("p"));
    line.getBoundingClientRect = () =>
        new DOMRect(300, y - scroller.scrollTop, 600, LINE);
    return line;
};
const topOf = (line: Element) => line.getBoundingClientRect().top;

beforeEach(() => {
    scroller = document.body.appendChild(document.createElement("div"));
    scroller.style.setProperty("scroll-padding-top", `${BAR}px`);
    scroller.getBoundingClientRect = () => new DOMRect(0, 0, 1200, 900);
});
afterEach(() => {
    document.body.innerHTML = "";
});

it("可见区从工具栏下沿算起", () => {
    expect(sightOf(scroller)).toEqual({ top: BAR, bottom: 900, height: 848 });
});

it("没有东西盖着时，可见区就是整个滚动区", () => {
    scroller.style.removeProperty("scroll-padding-top");
    expect(sightOf(scroller)).toEqual({ top: 0, bottom: 900, height: 900 });
});

it("跳到一节，标题停在工具栏下面", () => {
    const heading = lineAt(3000);
    bringToTop(scroller, heading);
    expect(topOf(heading)).toBe(BAR + INSET);
});

it("往下翻一屏，留下来的两行从工具栏下面开始", () => {
    scroller.scrollTop = 1000;
    const bottom = 1900;
    const kept = lineAt(bottom - 2.5 * LINE);
    turn(scroller, 1, LINE);
    expect(topOf(kept)).toBe(BAR + INSET);
});

it("往上翻一屏，原来在工具栏下面的第三行成为最后一行", () => {
    scroller.scrollTop = 3000;
    const third = lineAt(3000 + BAR + INSET + 2 * LINE);
    turn(scroller, -1, LINE);
    expect(topOf(third)).toBe(900 - LINE);
});
