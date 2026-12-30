// @vitest-environment jsdom
// 书架在上面换了长短，正在看的结尾留在原处；没在看它时不去动滚动。
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { holdBelow } from "../explore/today/hold";

const VIEW = 800;
let grown: () => void;
let release: () => void;
/** 上面那一块多高；下面紧挨着它 */
let above = 1000;
const scroller = document.createElement("div");
const block = document.createElement("div");
const close = document.createElement("div");

beforeEach(() => {
    vi.stubGlobal(
        "ResizeObserver",
        class {
            constructor(changed: () => void) {
                grown = changed;
            }
            observe() {}
            disconnect() {}
        },
    );
    above = 1000;
    scroller.scrollTop = 0;
    vi.spyOn(scroller, "clientHeight", "get").mockReturnValue(VIEW);
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue({
        top: 40,
    } as DOMRect);
    vi.spyOn(close, "getBoundingClientRect").mockImplementation(
        () => ({ top: 40 + above - scroller.scrollTop }) as DOMRect,
    );
});
afterEach(() => {
    release();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

const read = (from: number) => {
    scroller.scrollTop = from;
    release = holdBelow(scroller, block, close);
};
const resize = (to: number) => {
    above = to;
    grown();
};

it("正在看下面时，上面变长变短都不动", () => {
    read(700);
    resize(1300);
    expect(scroller.scrollTop).toBe(1000);
    resize(900);
    expect(scroller.scrollTop).toBe(600);
});

it("滚动以后按新的位置算", () => {
    read(0);
    scroller.scrollTop = 900;
    scroller.dispatchEvent(new Event("scroll"));
    resize(1200);
    expect(scroller.scrollTop).toBe(1100);
});

it("看的是上面时，下面让开就是了", () => {
    read(100);
    resize(1300);
    expect(scroller.scrollTop).toBe(100);
});

it("浏览器已经收短了滚动，不再补一次", () => {
    read(700);
    // 内容短了 100，本来就到底的页面也跟着收了 100
    scroller.scrollTop = 600;
    resize(900);
    expect(scroller.scrollTop).toBe(600);
});
