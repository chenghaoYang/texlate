// @vitest-environment jsdom
// 焦点模式：哪几块一起清楚，滚动、点击、按空格时怎样换到下一份。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFocus, type Focus } from "../reader/reading/focus";

const WINDOW = 900;
const LINE = 32;
let scroller: HTMLElement;
let body: HTMLElement;
let focus: Focus;
/** 已经要求滑到哪里，由 `glide` 走过去 */
let goal: number | undefined;

const leaves = () => [...scroller.querySelectorAll<HTMLElement>("[data-h]")];
const heightOf = (leaf: HTMLElement) => Number(leaf.dataset.h);

/** 假的版面：写着高度的元素自上而下排开，别的元素正好包住里面的 */
function rectOf(box: HTMLElement): DOMRect {
    const all = leaves();
    const own = box.dataset.h ? [box] : all.filter((one) => box.contains(one));
    const before = all.slice(0, all.indexOf(own[0]));
    const sum = (list: HTMLElement[]) =>
        list.reduce((total, one) => total + heightOf(one), 0);
    return new DOMRect(0, sum(before) - scroller.scrollTop, 600, sum(own));
}

const block = (name: string, height: number, tag = "div") => {
    const box = document.createElement(tag);
    box.className = name;
    box.dataset.h = String(height);
    return box;
};
const para = (height = 200) => block("read-p", height);
/** `words` 是每一项的字数 */
function list(items: number, words: number): HTMLElement {
    const box = document.createElement("ul");
    box.className = "read-list";
    for (let at = 0; at < items; at++) {
        const item = block("", 60, "li");
        item.textContent = "字".repeat(words);
        box.append(item);
    }
    return box;
}

function open(...blocks: HTMLElement[]) {
    body.append(...blocks);
    focus.set(true);
    focus.look();
}
const lit = () => [...scroller.querySelectorAll<HTMLElement>(".read-now")];
const topOf = (box: HTMLElement) => box.getBoundingClientRect().top;
/** 一点一点滚过去，记下依次清楚过的几份（每份取最后一块） */
function scroll(distance: number, step = 20): HTMLElement[] {
    const seen: HTMLElement[] = [];
    const sign = Math.sign(distance);
    for (let done = 0; done < Math.abs(distance); done += step) {
        scroller.scrollTop += sign * step;
        focus.look();
        const now = lit().at(-1)!;
        if (now !== seen.at(-1)) seen.push(now);
    }
    return seen;
}
function glide() {
    const to = goal ?? scroller.scrollTop;
    while (scroller.scrollTop !== to) {
        const left = to - scroller.scrollTop;
        scroller.scrollTop += Math.abs(left) < 2 ? left : Math.trunc(left / 2);
        focus.look();
    }
}
const press = (direction: 1 | -1 = 1) => {
    goal = undefined;
    focus.step(direction, LINE);
    glide();
};

beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
        function (this: HTMLElement) {
            return this === scroller
                ? new DOMRect(0, 0, 1200, WINDOW)
                : rectOf(this);
        },
    );
    scroller = document.createElement("div");
    let at = 0;
    const most = () =>
        Math.max(
            leaves().reduce((sum, one) => sum + heightOf(one), 0) +
                400 -
                WINDOW,
            0,
        );
    Object.defineProperties(scroller, {
        clientHeight: { value: WINDOW },
        scrollHeight: { get: () => most() + WINDOW },
        scrollTop: {
            get: () => at,
            set: (to: number) => (at = Math.min(Math.max(to, 0), most())),
        },
    });
    scroller.scrollTo = ((to: ScrollToOptions) =>
        (goal = to.top)) as typeof scroller.scrollTo;
    goal = undefined;
    body = document.createElement("div");
    scroller.append(block("read-head", 240, "header"), body);
    document.body.append(scroller);
    focus = createFocus(() => ({ pane: document.body, scroller, body }));
});
afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
    document.body.removeAttribute("data-focus");
});

describe("哪几块算一份", () => {
    const together = (from: HTMLElement) => {
        focus.aim(topOf(from) + 1);
        return lit();
    };

    it("标题和它下面那一块一起清楚，几级标题连着也是", () => {
        const [h2, h3] = [block("read-h", 60, "h2"), block("read-h", 40, "h3")];
        const [first, second] = [para(), para()];
        open(h2, h3, first, second);
        expect(together(h2)).toEqual([h2, h3, first]);
        expect(together(second)).toEqual([second]);
    });

    it("长列表一项一项来，几行就写完的整个一起", () => {
        const [long, short] = [list(3, 120), list(3, 20)];
        open(long, short);
        expect(together(long)).toEqual([long.children[0]]);
        expect(together(short)).toEqual([short]);
    });

    it("还在一段一段排的时候，标题先亮着，下面那一段排出来就跟上", () => {
        const heading = block("read-h", 60, "h2");
        open(heading);
        expect(together(heading)).toEqual([heading]);
        const first = para();
        body.append(first);
        focus.look();
        expect(lit()).toEqual([heading, first]);
    });
});

describe("滚动", () => {
    it("打开时题头清楚；一直滚到底，每一份都轮到一次，最后停在最后一份上", () => {
        const blocks = [
            para(),
            para(60),
            para(700),
            para(40),
            para(),
            para(80),
        ];
        open(...blocks);
        expect(lit()).toEqual([scroller.querySelector(".read-head")]);
        const seen = scroll(5000);
        expect(seen.filter((one) => one !== scroller.firstChild)).toEqual(
            blocks,
        );
    });

    it("再滚回去，次序正好反过来", () => {
        const blocks = [
            para(),
            para(60),
            para(700),
            para(40),
            para(),
            para(80),
        ];
        open(...blocks);
        scroll(5000);
        expect(scroll(-5000)).toEqual([
            ...blocks.toReversed(),
            scroller.firstChild,
        ]);
    });

    it("点了下面一段再往下滚，接着是它的下一段，不会跳回上面，也不漏掉谁", () => {
        const blocks = Array.from({ length: 12 }, () => para(150));
        open(...blocks);
        scroll(400);
        const low = blocks.find((one) => topOf(one) > 600)!;
        focus.aim(topOf(low) + 10);
        expect(lit()).toEqual([low]);
        const from = blocks.indexOf(low);
        expect(scroll(600)).toEqual(blocks.slice(from, from + 3));
    });

    it("改了字号，清楚的还是原来那一段", () => {
        const blocks = Array.from({ length: 12 }, () => para(150));
        open(...blocks);
        scroll(700);
        const [now] = lit();
        const place = topOf(now);
        for (const one of leaves()) one.dataset.h = String(heightOf(one) * 1.4);
        scroller.scrollTop += topOf(now) - place;
        focus.look();
        expect(lit()).toEqual([now]);
    });

    it("关上以后没有哪一段特别", () => {
        open(para(), para());
        focus.set(false);
        focus.look();
        expect(lit()).toEqual([]);
        expect(focus.line()).toBeUndefined();
    });
});

describe("按空格", () => {
    it("每次换到下一段，都停在同一个高度；退回来也是", () => {
        const blocks = Array.from({ length: 12 }, () => para(180));
        open(...blocks);
        press();
        press();
        press();
        expect(lit()).toEqual([blocks[2]]);
        const place = topOf(blocks[2]);
        press();
        expect(lit()).toEqual([blocks[3]]);
        expect(topOf(blocks[3])).toBeCloseTo(place, 0);
        press(-1);
        expect(lit()).toEqual([blocks[2]]);
        expect(topOf(blocks[2])).toBeCloseTo(place, 0);
    });

    it("滑过去的路上不换来换去，没滑完又按一下就再往下一段", () => {
        const blocks = Array.from({ length: 12 }, () => para(180));
        open(...blocks);
        press();
        press();
        focus.step(1, LINE);
        scroller.scrollTop += 40;
        focus.look();
        expect(lit()).toEqual([blocks[2]]);
        press();
        expect(lit()).toEqual([blocks[3]]);
    });

    it("比窗口还长的一份先翻完，再换下一份", () => {
        const [long, next] = [para(1500), para()];
        open(para(), long, next, para(), para());
        press();
        press();
        expect(lit()).toEqual([long]);
        press();
        expect(lit()).toEqual([long]);
        press();
        expect(lit()).toEqual([next]);
    });

    it("最后一段之后再按，就留在那里", () => {
        const blocks = [para(), para()];
        open(...blocks);
        press();
        press();
        press();
        expect(lit()).toEqual([blocks[1]]);
    });
});
