// @vitest-environment jsdom
// 回答往下长时跟不跟：人自己到了末尾才跟，往上一滚就停；新的一块太高时停在它开头。
import { createRoot, createSignal } from "solid-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createFollow, type Follow } from "../explore/ask/follow";

const VIEW = 600;

/** 一个窗口高 600 的页面：blocks 是各块的高度，输入框占住最底下 100 */
function page(...blocks: number[]) {
    let top = 0;
    let slid = 0;
    let grown = () => {};
    vi.stubGlobal(
        "ResizeObserver",
        class {
            constructor(run: () => void) {
                grown = run;
            }
            observe() {}
            disconnect() {}
        },
    );
    const scroller = document.createElement("main");
    const column = document.createElement("div");
    const dock = document.createElement("div");
    scroller.append(column, dock);
    document.body.replaceChildren(scroller);
    const rect = (el: Element, y: () => number, height: () => number) => {
        el.getBoundingClientRect = () =>
            ({ top: y(), bottom: y() + height() }) as DOMRect;
    };
    const sum = (heights: number[]) => heights.reduce((a, b) => a + b, 0);
    const draw = () => {
        column.replaceChildren(
            ...blocks.map((height, i) => {
                const el = document.createElement("section");
                el.className = "block";
                rect(
                    el,
                    () => sum(blocks.slice(0, i)) - top + slid,
                    () => height,
                );
                return el;
            }),
        );
    };
    draw();
    rect(
        scroller,
        () => 0,
        () => VIEW,
    );
    rect(
        dock,
        () => VIEW - 100,
        () => 100,
    );
    const scrollTo = (y: number) => {
        top = Math.max(0, Math.min(y, sum(blocks) + 100 - VIEW));
        scroller.dispatchEvent(new Event("scroll"));
    };
    Object.defineProperty(scroller, "scrollTop", { get: () => top });
    scroller.scrollBy = ((to: ScrollToOptions) =>
        scrollTo(top + to.top!)) as typeof scroller.scrollBy;
    let follow!: Follow;
    const [live, setLive] = createSignal(true);
    const dispose = createRoot((stop) => {
        follow = createFollow({
            scroller: () => scroller,
            column: () => column,
            end: () => column.lastElementChild!,
            dock: () => dock,
            live,
        });
        return stop;
    });
    return {
        follow,
        dispose,
        at: () => top,
        /** 人用滚轮滚到某处 */
        wheel(y: number) {
            scroller.dispatchEvent(new Event("wheel"));
            scrollTo(y);
        },
        /** 点一下页面里的按钮，页面随后自己滚到某处 */
        press(y: number) {
            column.dispatchEvent(new Event("pointerdown", { bubbles: true }));
            scrollTo(y);
        },
        /** 整列带着位移，像刚发问时那样往上升；0 是停下来了 */
        slide(by: number) {
            column.style.transform = by ? `matrix(1, 0, 0, 1, 0, ${by})` : "";
            slid = by;
        },
        add(height: number) {
            blocks.push(height);
            draw();
            grown();
        },
        setLive,
    };
}

let now = 0;
beforeEach(() => {
    now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (now += 1000));
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

it("没有动过手时，内容接在下面，页面不动，只说末尾在下方", () => {
    const { add, at, follow, dispose } = page(300);
    expect(follow.below()).toBe(false);
    add(400);
    expect(at()).toBe(0);
    expect(follow.below()).toBe(true);
    dispose();
});

it("自己滚到末尾以后跟着往下走，往上一滚就停", () => {
    vi.spyOn(performance, "now").mockReturnValue(5);
    const { add, at, wheel, follow, dispose } = page(500, 300);
    wheel(400);
    expect(follow.below()).toBe(false);
    add(200);
    expect(at()).toBeGreaterThan(400);
    const reached = at();
    wheel(reached - 200);
    const left = at();
    add(200);
    expect(at()).toBe(left);
    expect(follow.below()).toBe(true);
    dispose();
});

it("新来的一块比窗口还高时，停在它的开头，不跳到它的末尾", () => {
    vi.spyOn(performance, "now").mockReturnValue(5);
    const { add, at, wheel, dispose } = page(500, 300);
    wheel(400);
    add(1500);
    // 上一块末尾在 800，新的一块从那里开始，留出一点看得见的距离
    expect(at()).toBeLessThan(800);
    expect(at()).toBeGreaterThan(600);
    dispose();
});

it("点回到最新就到末尾，并从此跟着", () => {
    const { add, at, follow, dispose } = page(500, 700);
    follow.latest();
    const reached = at();
    expect(reached).toBeGreaterThan(300);
    add(200);
    expect(at()).toBeGreaterThan(reached);
    dispose();
});

it("点了按钮以后页面自己滚到末尾，不算人滚的，不从此跟着", () => {
    vi.spyOn(performance, "now").mockReturnValue(5);
    const { add, at, press, dispose } = page(500, 300);
    press(400);
    add(400);
    expect(at()).toBe(300);
    dispose();
});

it("新问的一问正往上升时，位置按停下来以后的算", () => {
    vi.spyOn(performance, "now").mockReturnValue(5);
    const { add, at, wheel, slide, follow, dispose } = page(700, 100);
    wheel(300);
    slide(560);
    add(50);
    // 末尾停下来时就在输入框上方，不用再滚
    expect(follow.below()).toBe(false);
    expect(at()).toBeLessThan(400);
    slide(0);
    dispose();
});

it("上一问跟到了末尾，新的一问仍然从头读起", () => {
    vi.spyOn(performance, "now").mockReturnValue(5);
    const { add, at, wheel, follow, setLive, dispose } = page(500, 300);
    wheel(400);
    setLive(false);
    setLive(true);
    const before = at();
    add(400);
    expect(at()).toBe(before);
    expect(follow.below()).toBe(true);
    dispose();
});
