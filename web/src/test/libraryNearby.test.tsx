// @vitest-environment jsdom
// 几百篇的论文库：内容只放在画面附近，搜索、全选和拖动仍然算上全部。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

import { layout } from "../library/view";
import {
    $$,
    cargo,
    choose,
    click,
    drag,
    here,
    item,
    list,
    listed,
    openLibrary,
    picked,
    press,
    text,
    type,
} from "./_librarypage";

const ROW = 60;
/** 放了内容的比占着位置的高一点，就像搜索时多出来的那行章节 */
const FILLED = 80;
/** 筛选标签和第一行离页面顶端多远 */
const FILTERS = 140;
const FIRST = 200;
const NAMES = Array.from({ length: 300 }, (_, n) => `p${n}`);

const page = () => $$("main")[0];
const drawn = () =>
    $$("[data-paper]")
        .filter((el) => el.childElementCount)
        .map((el) => el.dataset.paper!);
const topOf = (id: string) => item(id).getBoundingClientRect().top;
function scrollTo(y: number) {
    page().scrollTop = y;
    page().dispatchEvent(new Event("scroll"));
}

// jsdom 不排版，这里给一个：一行一篇往下排，页面和窗口一样高
beforeEach(() => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
        function (this: Element) {
            const rows = $$("[data-paper]");
            const at = rows.indexOf(this as HTMLElement);
            const height = (el: Element) =>
                el.childElementCount ? FILLED : ROW;
            const top = this.matches(".lib-filters")
                ? FILTERS - page().scrollTop
                : at < 0
                  ? 0
                  : rows
                        .slice(0, at)
                        .reduce((sum, el) => sum + height(el), FIRST) -
                    page().scrollTop;
            const tall = at < 0 ? window.innerHeight : height(this);
            return {
                ...{ top, bottom: top + tall, height: tall },
                ...{ left: 0, right: 900, width: 900, x: 0, y: top },
            } as DOMRect;
        },
    );
});
afterEach(() => vi.restoreAllMocks());

/** 滚动停下来、地址写好都要等一会儿 */
const rest = () => new Promise((done) => setTimeout(done, 300));

/** 三百篇，p0 最新；第 280 篇的题目与众不同，前两百篇里双数的读完了 */
async function open(at = "#/tasks") {
    const server = await openLibrary({
        at,
        tasks: Object.fromEntries(
            NAMES.map((id, n) => [
                id,
                {
                    created_at: 1_000 - n,
                    ...(n === 280 && { title: "Needle in a Haystack" }),
                    paper: {
                        reading:
                            n < 200 && n % 2 === 0 ? "finished" : "unopened",
                    },
                },
            ]),
        ),
    });
    layout.set("list");
    return server;
}

it("内容只放在画面上下各一屏以内，其余占着位置，滚过去才放", async () => {
    await open();
    expect(listed()).toEqual(NAMES);
    expect(drawn()[0]).toBe("p0");
    expect(drawn().length).toBeLessThan(30);

    scrollTo(9_000);
    const now = drawn();
    expect(now.length).toBeLessThan(45);
    expect(now).not.toContain("p0");
    const seen = NAMES.filter(
        (id) => topOf(id) + ROW > 0 && topOf(id) < window.innerHeight,
    );
    expect(now).toEqual(expect.arrayContaining(seen));
});

it("上面的内容放进来变高了，眼前那一篇不动", async () => {
    await open();
    page().scrollTop = 9_000;
    const seen = NAMES.find((id) => topOf(id) + ROW > 0)!;
    const before = topOf(seen);
    page().dispatchEvent(new Event("scroll"));
    expect(drawn()[0]).not.toBe(seen);
    expect(topOf(seen)).toBe(before);
});

it("没放内容的也搜得到，也算在全选里", async () => {
    await open();
    expect(drawn()).not.toContain("p280");
    list().focus();
    press("a", { metaKey: true });
    expect(text($$(".lib-bar")[0])).toContain("300");
    press("Escape");
    expect(picked()).toEqual([]);

    await type(".ui-search input", "needle");
    expect(drawn()).toEqual(["p280"]);
    expect(text(item("p280"))).toContain("Needle in a Haystack");
});

it("一起拖动的几篇里，离画面远的画不出封面，用白纸垫在下面", async () => {
    await open();
    click("p0");
    scrollTo(17_500);
    click("p299", { metaKey: true });
    expect(drawn()).not.toContain("p0");
    const data = cargo();
    let sheets: string[] = [];
    data.setDragImage = () => {
        sheets = $$(".lib-stack > *").map((el) =>
            el.matches("b") ? text(el) : el.innerHTML ? "封面" : "白纸",
        );
    };
    drag(item("p299"), "dragstart", data);
    expect(sheets).toEqual(["白纸", "封面", "2"]);
});

describe("换一张清单时看到哪里", () => {
    const search = (words: string) => type(".ui-search input", words);

    it("在很下面开始搜索，从第一个结果看起；清掉以后回到原来那一篇", async () => {
        await open();
        scrollTo(9_000);
        const seen = NAMES.find((id) => topOf(id) + ROW > 0)!;
        const before = topOf(seen);
        await rest();

        await search("p1");
        expect(page().scrollTop).toBe(0);
        await search("");
        expect(topOf(seen)).toBe(before);
    });

    it("再搜同一个词还是从头看", async () => {
        await open();
        await search("p");
        scrollTo(6_000);
        await rest();
        await search("");
        await search("p");
        expect(page().scrollTop).toBe(0);
    });

    it("搜完马上往下看，搜索词写进地址时画面不动", async () => {
        await open();
        await search("p1");
        scrollTo(2_000);
        const at = page().scrollTop;
        await rest();
        expect(here()).toMatchObject({ query: "p1" });
        expect(page().scrollTop).toBe(at);
    });

    it("筛选标签在眼前时点它，画面不动；已经滚过去了就从头看", async () => {
        await open();
        scrollTo(60);
        await choose("已读100");
        expect(page().scrollTop).toBe(60);
        scrollTo(2_000);
        await choose("已读100");
        expect(page().scrollTop).toBe(0);
    });
});
