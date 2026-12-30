// @vitest-environment jsdom
// 在重排的正文里查找：跨着几截的词找得到，藏着的语言不算，前后跳转绕得回来，正文重排之后命中
// 还在原处，关上就什么也不留；没有系统高亮的浏览器也看得见停在哪里。

import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DocBlock, DocInline, ReadingDocument } from "../api/client";
import { FIND_STATE } from "../reader/logic/paneUtils";
import { sightOf } from "../reader/logic/sight";
import { bring } from "../reader/reading/bring";
import { el } from "../reader/reading/dom";
import { createFinder, type Finder } from "../reader/reading/find";
import { layOut } from "../reader/reading/page";
import { PAPER_THEMES } from "../theme/catalog";
import { readerPalette } from "../theme/palette";
import { apart, colorOf, contrast } from "./_color";
import { dropLines, LINE, stubHighlights, stubLines, WINDOW } from "./_findkit";

const css = readFileSync("src/reader/reading/reading.css", "utf8");

let page: HTMLElement;
let scroller: HTMLElement;
let article: HTMLElement;
let finder: Finder;
let marks: ReturnType<typeof stubHighlights>;
const reveal = vi.fn();
const elsewhere = vi.fn();

const math = (tex: string): DocInline => ({ type: "math", tex });
const span = (type: "strong" | "em", ...children: DocInline[]): DocInline =>
    ({ type, children }) as DocInline;
let ids = 0;
const para = (
    en: DocInline[] | string,
    zh: DocInline[] | string | null = null,
    seq = ++ids,
): DocBlock => {
    const parts = (text: DocInline[] | string) =>
        typeof text === "string" ? [text] : text;
    return {
        type: "para",
        id: `p${++ids}`,
        text: { seq, en: parts(en), zh: zh && parts(zh) },
    } as DocBlock;
};

type View = "zh" | "en" | "pair" | "side";
/** 排好一页，两种语言都写出来，再打开查找 */
async function open(
    blocks: DocBlock[],
    view: View = "zh",
    references: ReadingDocument["references"] = [],
) {
    page.dataset.view = view;
    const body = article.appendChild(el("div", "read-body"));
    const laid = await layOut(
        {
            title: null,
            authors: [],
            published: "",
            blocks,
            references,
            labels: {},
        },
        body,
        () => false,
        () => {},
    );
    for (const write of laid!.sheet.originals.values()) write();
    start();
    return body;
}
function start() {
    finder = createFinder({
        root: () => article,
        sight: () => sightOf(scroller),
        reveal,
        elsewhere,
    });
    finder.on("updatefindcontrolstate", (event) => {
        said = event as typeof said;
    });
}
/** 查找条最后一次听到的 */
let said: {
    state: number;
    matchesCount: { current: number; total: number };
    elsewhere?: string;
};
const find = (query: string, more: object = {}) => {
    finder.dispatch("find", { query, highlightAll: true, ...more });
    const { current, total } = said.matchesCount;
    return `${current}/${total}`;
};
const again = (query: string, more: object = {}) =>
    find(query, { type: "again", ...more });
const words = () => marks.all().map(String);
/** 停在哪一段 */
const here = () =>
    marks.now()?.startContainer.parentElement?.closest("p, div, li")
        ?.textContent;

beforeEach(() => {
    document.head.innerHTML = "<style></style>";
    document.querySelector("style")!.textContent = css;
    page = document.body.appendChild(el("section", "read-type"));
    scroller = page.appendChild(el("div", "read-scroll"));
    article = scroller.appendChild(el("article", "read-page"));
    marks = stubHighlights();
    stubLines(() => scroller);
    reveal.mockClear();
    elsewhere.mockReset();
});
afterEach(() => {
    finder?.dispose();
    document.body.replaceChildren();
    document.head.replaceChildren();
    dropLines();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("找得到、找得准", () => {
    it("一句话跨着加粗、强调、链接和脚注号，照样连起来找", async () => {
        const link = {
            type: "link",
            href: "https://example.org",
            children: ["large model"],
        } as DocInline;
        const note = { type: "note", children: ["see below"] } as DocInline;
        await open([
            para([
                "We ",
                span("strong", "train"),
                note,
                " the ",
                link,
                " ",
                span("em", "twice"),
                ".",
            ]),
        ]);
        expect(find("train the large model twice")).toBe("1/1");
        const { startContainer, endContainer, endOffset } = marks.now()!;
        expect([startContainer.textContent, endContainer.textContent]).toEqual([
            "train",
            "twice",
        ]);
        expect(endOffset).toBe(5);
    });

    it("软连字符不挡路，命中处仍从词头到词尾", async () => {
        await open([para("an opti\u00admi\u00adzation step")]);
        expect(find("optimization")).toBe("1/1");
        expect(words()).toEqual(["opti\u00admi\u00adzation"]);
    });

    it("小写会变长的字母后面，命中处不会错位", async () => {
        await open([para("İİİ İstanbul data"), para("İ then DATA")]);
        find("data");
        expect(words()).toEqual(["data", "DATA"]);
    });

    it("公式只认看得见的那一份，源码不算；前后的话能跨着公式找", async () => {
        await open([
            para(["The rate ", math("\\alpha"), " is small."]),
            para(["Set ", math("x"), "."]),
        ]);
        expect(find("alpha")).toBe("0/0");
        expect(said.state).toBe(FIND_STATE.notFound);
        expect(find("α")).toBe("1/1");
        expect(find("rate α is small")).toBe("1/1");
        expect(marks.now()!.endContainer.textContent).toContain("is small");
    });

    it("不会把两段、两格、标题和正文连起来", async () => {
        const cell = (text: string) => ({ en: [text], zh: null });
        await open([
            para("ends here"),
            para("there it starts"),
            {
                type: "table",
                id: "t",
                align: ["l", "l"],
                head: 0,
                rows: [{ cells: [cell("left"), cell("right")] }],
            } as unknown as DocBlock,
        ]);
        expect(find("here there")).toBe("0/0");
        expect(find("leftright")).toBe("0/0");
        expect(find("left right")).toBe("0/0");
    });

    it("编号和标题之间的空隙是样式画的，查的时候当一个空格", async () => {
        await open([
            {
                type: "heading",
                id: "h",
                level: 1,
                number: "3.1",
                appendix: false,
                text: { seq: 1, en: ["Method"], zh: null },
            },
        ]);
        expect(find("3.1 method")).toBe("1/1");
        const { startContainer, endContainer } = marks.now()!;
        expect(startContainer.textContent).toBe("3.1");
        expect(endContainer.textContent).toBe("Method");
    });

    it("列表的记号和代码行号不是正文", async () => {
        await open([
            {
                type: "list",
                id: "l",
                style: "ordered",
                items: [{ id: "l1", mark: "7.", blocks: [para("seven")] }],
            } as unknown as DocBlock,
        ]);
        expect(find("7")).toBe("0/0");
    });

    it("大小写、全词、重音照选项来，字母挨着汉字也算全词", async () => {
        await open([para("x", "RL方法，不是URL，也不是rl。"), para("naïve")]);
        expect(find("RL")).toBe("1/3");
        expect(find("RL", { entireWord: true })).toBe("1/2");
        expect(find("RL", { entireWord: true, caseSensitive: true })).toBe(
            "1/1",
        );
        expect(find("naive")).toBe("1/1");
        expect(find("naive", { matchDiacritics: true })).toBe("0/0");
    });

    it("几万处命中也数得准，画只画眼前的一批，滚远了跟着换", async () => {
        await open([]);
        const line = el("p");
        const rows = Array.from({ length: 3000 }, (_, at) =>
            document.createTextNode(at === 2900 ? "last " : "word "),
        );
        // 挨着的文字节点各占一行，假版面才量得出高低
        for (const row of rows) line.append(el("span", "", row));
        article.append(line);
        vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(
            () => new DOMRect(0, 0, 800, WINDOW),
        );
        const at = new Map(rows.map((row, index) => [row as Node, index]));
        Range.prototype.getClientRects = function (this: Range) {
            const y = at.get(this.startContainer)! * LINE - scroller.scrollTop;
            return [new DOMRect(0, y, 10, 10)] as unknown as DOMRectList;
        };
        expect(find("word")).toBe("1/2999");
        expect(marks.all()).toHaveLength(1200);
        const shows = (index: number) =>
            marks.all().some((range) => range.startContainer === rows[index]);
        expect([shows(0), shows(2000)]).toEqual([true, false]);
        scroller.scrollTop = 2000 * LINE;
        finder.look();
        expect([shows(0), shows(2000)]).toEqual([false, true]);
        expect(said.matchesCount.current).toBe(1);

        // 停着的还是第一处；开关「全部高亮」、正文又变了，画的都是眼前这一批
        const toggle = { type: "highlightallchange" };
        find("word", { ...toggle, highlightAll: false });
        find("word", toggle);
        expect([shows(0), shows(2000)]).toEqual([false, true]);
        vi.useFakeTimers();
        finder.changed();
        await vi.advanceTimersByTimeAsync(500);
        expect([shows(0), shows(2000)]).toEqual([false, true]);
        expect(said.matchesCount.current).toBe(1);
        // 下一处从停着的那一处接着走，画的也回到那里
        expect(again("word")).toBe("2/2999");
        expect([shows(1), shows(2000)]).toEqual([true, false]);
    });
});

describe("两种语言", () => {
    const blocks = () => [
        para("BERT reads text.", "BERT读文字。", 11),
        para("Trees grow tall.", "树会长高。", 12),
        para("We use BERT again.", "再次使用BERT。", 13),
    ];

    it("只看一种语言时，藏着的那一种不算；对照着看时两种都算，译文在前", async () => {
        await open(blocks(), "zh");
        expect(find("BERT")).toBe("1/2");
        expect(here()).toBe("BERT读文字。");
        page.dataset.view = "en";
        finder.changed();
        expect(find("BERT", { caseSensitive: true })).toBe("1/2");
        expect(here()).toBe("BERT reads text.");
        for (const view of ["pair", "side"]) {
            find("");
            page.dataset.view = view;
            finder.changed();
            expect(find("bert")).toBe("1/4");
            const order = [here()];
            for (let n = 0; n < 3; n++) {
                again("bert");
                order.push(here());
            }
            expect(order).toEqual([
                "BERT读文字。",
                "BERT reads text.",
                "再次使用BERT。",
                "We use BERT again.",
            ]);
        }
    });

    it("眼前没有、另一种语言里有的词，停在对应的那一段，并且说明白", async () => {
        elsewhere.mockReturnValue({ side: "original", seqs: [12] });
        await open(blocks(), "zh");
        expect(find("trees")).toBe("1/1");
        expect(elsewhere).toHaveBeenCalledOnce();
        expect(words()).toEqual(["树会长高。"]);
        expect(said.elsewhere).toBe("original");
        // 眼前就有的，不去问另一种语言
        expect(find("文字")).toBe("1/1");
        expect(elsewhere).toHaveBeenCalledOnce();
        expect(said.elsewhere).toBeUndefined();
    });

    it("两种语言里都没有，就是没有", async () => {
        elsewhere.mockReturnValue({ side: "original", seqs: [] });
        await open(blocks(), "zh");
        expect(find("rivers")).toBe("0/0");
        expect(said.state).toBe(FIND_STATE.notFound);
        expect(reveal).not.toHaveBeenCalled();
    });

    it("双栏论文重排之后按读的先后走：图注、正文、脚注各在自己的位置", async () => {
        const figure = {
            type: "float",
            id: "f",
            kind: "figure",
            number: "1",
            caption: { seq: 32, en: ["Token flow."], zh: ["词元流向。"] },
            blocks: [],
        } as unknown as DocBlock;
        await open(
            [
                para("Left column token.", "左栏的词元。", 31),
                figure,
                para("Right column token.", "右栏的词元。", 33),
            ],
            "side",
        );
        const order: (string | undefined)[] = [];
        for (let n = 0; n < 6; n++) {
            again("token");
            const at = marks.now()!.startContainer.parentElement;
            order.push(at?.closest<HTMLElement>("[data-chunk]")?.dataset.chunk);
        }
        expect(order).toEqual(["31", "32", "33", "31", "32", "33"]);
    });
});

describe("前后跳转", () => {
    const rows = (count: number) =>
        Array.from({ length: count }, (_, at) => para(`Row ${at} has a loss.`));

    it("到头了从另一头接着，次序和总数一直报着", async () => {
        await open(rows(3));
        const seen = [find("loss"), again("loss"), again("loss")];
        expect(seen).toEqual(["1/3", "2/3", "3/3"]);
        expect(said.state).toBe(FIND_STATE.found);
        expect(again("loss")).toBe("1/3");
        expect(said.state).toBe(FIND_STATE.wrapped);
        expect(again("loss", { findPrevious: true })).toBe("3/3");
        expect(said.state).toBe(FIND_STATE.wrapped);
        expect(here()).toBe("Row 2 has a loss.");
        expect(reveal).toHaveBeenCalledTimes(5);
    });

    it("从读到的地方开始；往回找就是上面最近的一处", async () => {
        await open(rows(40));
        scroller.scrollTop = 20 * LINE;
        expect(find("loss")).toBe("21/40");
        expect(here()).toBe("Row 20 has a loss.");
        finder.dispatch("findbarclose", {});
        expect(find("loss", { findPrevious: true })).toBe("20/40");
    });

    it("接着打字时留在原处，自己滚开之后从新的地方开始", async () => {
        await open(rows(60));
        scroller.scrollTop = 10 * LINE;
        find("has");
        again("has");
        expect(again("has")).toBe("13/60");
        expect(find("has a")).toBe("13/60");
        expect(find("ha")).toBe("13/60");
        scroller.scrollTop = 40 * LINE;
        expect(find("has a loss")).toBe("41/60");
    });

    it("改了词马上回车，查的是新词，不是在旧的命中里往下走", async () => {
        await open([para("alpha beta"), para("beta"), para("alpha")]);
        expect(find("alpha")).toBe("1/2");
        expect(again("beta")).toBe("1/2");
        expect(here()).toBe("alpha beta");
    });

    it("边打字边查时直接换过去，按下一处才滑过去", async () => {
        await open(rows(3));
        find("loss");
        expect(reveal.mock.lastCall![1]).toBe(false);
        again("loss");
        expect(reveal.mock.lastCall![1]).toBe(true);
    });

    it("只看停着的那一处时，别处不画；开关这个选项不会跳走", async () => {
        await open(rows(3));
        find("loss");
        reveal.mockClear();
        find("loss", { type: "highlightallchange", highlightAll: false });
        expect(marks.all()).toEqual([]);
        expect(String(marks.now())).toBe("loss");
        find("loss", { type: "highlightallchange" });
        expect(marks.all()).toHaveLength(3);
        expect(reveal).not.toHaveBeenCalled();
    });
});

describe("正文变了", () => {
    beforeEach(() => vi.useFakeTimers());

    it("又排出几段，总数跟着加，停着的那一处不动，也不滚动", async () => {
        const body = await open([para("a loss"), para("b loss")]);
        find("loss");
        again("loss");
        const now = marks.now()!.startContainer;
        reveal.mockClear();
        const added = el("p", "", "one more loss");
        body.prepend(added);
        await vi.advanceTimersByTimeAsync(500);
        expect(said.matchesCount).toEqual({ current: 3, total: 3 });
        expect(marks.now()!.startContainer).toBe(now);
        expect(reveal).not.toHaveBeenCalled();
    });

    it("整篇换过之后，命中都在新的文字上；按下一处先到眼前这一处", async () => {
        const body = await open([para("a loss"), para("b loss")]);
        find("loss");
        const fresh = [el("p", "", "c loss"), el("p", "", "d loss")];
        body.replaceChildren(...fresh);
        await vi.advanceTimersByTimeAsync(500);
        expect(
            marks.all().every((range) => body.contains(range.startContainer)),
        ).toBe(true);
        expect(again("loss")).toBe("1/2");
        expect(here()).toBe("c loss");
        expect(again("loss")).toBe("2/2");
    });

    it("换了语言，命中换到看得见的那一种", async () => {
        await open([para("BERT reads.", "BERT读。")], "zh");
        find("BERT");
        expect(here()).toBe("BERT读。");
        page.dataset.view = "en";
        finder.changed();
        await vi.advanceTimersByTimeAsync(500);
        expect(said.matchesCount).toEqual({ current: 1, total: 1 });
        expect(here()).toBe("BERT reads.");
    });

    it("正文变短了、还没来得及重查时滚动，不会拿旧的位置去量", async () => {
        const body = await open([]);
        body.append(...Array.from({ length: 1300 }, () => el("p", "", "loss")));
        find("loss");
        body.replaceChildren(el("p", "", "one loss"));
        await Promise.resolve();
        finder.look();
        await vi.advanceTimersByTimeAsync(500);
        expect(said.matchesCount).toEqual({ current: 1, total: 1 });
    });

    it("选区的色块画在正文旁边，不算正文变了", async () => {
        await open([para("a loss")]);
        find("loss");
        const heard = vi.fn();
        finder.on("updatefindmatchescount", heard);
        const layer = el("div", "ty-picked");
        article.prepend(layer);
        layer.append(el("i"));
        await vi.advanceTimersByTimeAsync(500);
        expect(heard).not.toHaveBeenCalled();
    });
});

describe("关上", () => {
    it("高亮撤干净，正文再变也不再去查", async () => {
        const body = await open([para("a loss")]);
        find("loss");
        const heard = vi.fn();
        finder.on("updatefindcontrolstate", heard);
        finder.dispatch("findbarclose", {});
        expect(marks.registry.size).toBe(0);
        vi.useFakeTimers();
        body.append(el("p", "", "more loss"));
        await vi.advanceTimersByTimeAsync(500);
        expect(heard).not.toHaveBeenCalled();
        expect(marks.registry.size).toBe(0);
    });

    it("不再听的就收不到了；清空输入框也撤掉高亮", async () => {
        await open([para("a loss")]);
        const heard = vi.fn();
        finder.on("updatefindmatchescount", heard);
        find("loss");
        expect(heard).toHaveBeenCalledOnce();
        finder.off("updatefindmatchescount", heard);
        expect(find("")).toBe("0/0");
        expect(heard).toHaveBeenCalledOnce();
        expect(said.state).toBe(FIND_STATE.found);
        expect(marks.registry.size).toBe(0);
    });

    it("只收走自己画的，后来打开的另一篇不受影响", async () => {
        await open([para("a loss")]);
        find("loss");
        const other = new Highlight();
        CSS.highlights.set("read-find", other);
        finder.dispose();
        expect(CSS.highlights.get("read-find")).toBe(other);
        expect(marks.registry.has("read-find-now")).toBe(false);
    });
});

describe("没有系统高亮的浏览器", () => {
    beforeEach(() => vi.stubGlobal("CSS", {}));
    const bars = (name = "i") =>
        document.querySelectorAll<HTMLElement>(`.read-hits > ${name}`);

    it("在文字下面垫色块，停着的那一处另画一块；下一处跟着走", async () => {
        await open([para("a loss"), para("b loss")]);
        find("loss");
        expect(bars()).toHaveLength(3);
        const place = bars(".now")[0].style.top;
        again("loss");
        expect(bars(".now")).toHaveLength(1);
        expect(bars(".now")[0].style.top).not.toBe(place);
        expect(reveal).toHaveBeenCalledTimes(2);
        finder.dispatch("findbarclose", {});
        expect(document.querySelector(".read-hits")).toBeNull();
    });

    it("自己垫的色块不会引得正文重查一遍", async () => {
        await open([para("a loss")]);
        const heard = vi.fn();
        finder.on("updatefindmatchescount", heard);
        vi.useFakeTimers();
        find("loss");
        await vi.advanceTimersByTimeAsync(1000);
        expect(heard).toHaveBeenCalledOnce();
    });

    it("宽表横着滑过去之后色块跟到新的位置，手滑也跟着", async () => {
        vi.useFakeTimers();
        await open([]);
        const cell = el("p", "", "loss");
        const table = article.appendChild(el("div", "read-frame", cell));
        Range.prototype.getClientRects = () =>
            [
                new DOMRect(900 - table.scrollLeft, 0, 60, 20),
            ] as unknown as DOMRectList;
        const left = () => bars(".now")[0].style.left;
        const origin = article.getBoundingClientRect().left;
        reveal.mockImplementationOnce(() => (table.scrollLeft = 580));
        find("loss");
        expect(left()).toBe(`${320 - origin}px`);
        table.scrollLeft = 700;
        table.dispatchEvent(new Event("scroll"));
        await vi.advanceTimersByTimeAsync(50);
        expect(left()).toBe(`${200 - origin}px`);
    });
});

describe("选中一段再去查", () => {
    it("选中的地方有公式、跨着几截，写出来的词查得到它自己", async () => {
        await open([
            para(["The rate ", math("\\alpha"), " is ", span("strong", "low")]),
            para("next"),
        ]);
        const [first, second] = article.querySelectorAll("p");
        const range = document.createRange();
        range.setStart(first.firstChild!, 4);
        range.setEnd(second.firstChild!, 2);
        document.getSelection()!.removeAllRanges();
        document.getSelection()!.addRange(range);
        // 跨到下一段的只取第一段
        const picked = finder.picked();
        expect(picked).toBe("rate α is low");
        expect(find(picked)).toBe("1/1");
        document.getSelection()!.removeAllRanges();
        expect(finder.picked()).toBe("");
    });
});

describe("带到眼前", () => {
    const BAR = 52;
    let went: ScrollToOptions[];
    /** 第 `line` 行里的一处 */
    const at = (line: number) => {
        const range = document.createRange();
        const lines = article.querySelectorAll("p");
        range.selectNodeContents(lines[line].firstChild!);
        return range;
    };
    const topAfter = (range: Range) => range.getBoundingClientRect().top;

    beforeEach(async () => {
        went = [];
        scroller.style.setProperty("scroll-padding-top", `${BAR}px`);
        Object.defineProperties(scroller, {
            scrollHeight: { value: 100 * LINE },
            clientHeight: { value: WINDOW },
        });
        scroller.scrollTo = ((to: ScrollToOptions) => {
            went.push(to);
            scroller.scrollTop = to.top!;
        }) as typeof scroller.scrollTo;
        start();
        article.append(
            ...Array.from({ length: 100 }, (_, n) => el("p", "", `line ${n}`)),
        );
    });

    it("停在工具栏下面、可见区中间一带；已经在那里就不滚", () => {
        const range = at(50);
        const landed = bring(scroller, range, true);
        expect(topAfter(range)).toBeCloseTo(landed);
        expect(landed).toBeGreaterThan(BAR + (WINDOW - BAR) * 0.2);
        expect(landed).toBeLessThan(BAR + (WINDOW - BAR) * 0.7);
        bring(scroller, at(51), true);
        expect(went).toHaveLength(1);
    });

    it("开头和末尾滚不到中间，能滚多少算多少", () => {
        scroller.scrollTop = 800;
        bring(scroller, at(0), true);
        expect(scroller.scrollTop).toBe(0);
        bring(scroller, at(99), true);
        expect(scroller.scrollTop).toBe(100 * LINE - WINDOW);
    });

    it("近的滑过去，远的直接换；要求减少动态效果时都不滑", () => {
        bring(scroller, at(20), true);
        bring(scroller, at(80), true);
        bring(scroller, at(60), false);
        expect(went.map((to) => to.behavior)).toEqual([
            "smooth",
            "auto",
            "auto",
        ]);
        vi.stubGlobal("matchMedia", () => ({ matches: true }));
        bring(scroller, at(45), true);
        expect(went.at(-1)!.behavior).toBe("auto");
    });

    it("命中在收着的参考文献里时展开；标题本来就露着，不用展开", () => {
        const list = el(
            "details",
            "",
            el("summary", "", "参考文献"),
            el("p", "", "an entry"),
        );
        article.append(list);
        const range = document.createRange();
        range.selectNodeContents(list.querySelector("summary")!.firstChild!);
        bring(scroller, range, false);
        expect(list.open).toBe(false);
        range.selectNodeContents(list.querySelector("p")!.firstChild!);
        bring(scroller, range, false);
        expect(list.open).toBe(true);
    });

    it("宽表自己横着滑到命中的那一格", () => {
        const frame = el("div", "read-frame", el("p", "", "cell"));
        article.append(frame);
        Object.defineProperties(frame, {
            scrollWidth: { value: 900 },
            clientWidth: { value: 300 },
        });
        frame.getBoundingClientRect = () => new DOMRect(0, 0, 300, 50);
        const range = document.createRange();
        range.selectNodeContents(frame.querySelector("p")!.firstChild!);
        range.getBoundingClientRect = () => new DOMRect(700, 0, 60, 20);
        bring(scroller, range, false);
        expect(frame.scrollLeft).toBe(580);
    });
});

describe("收着的参考文献", () => {
    const reference = (number: number, text: string) => ({
        key: `k${number}`,
        number,
        name: { en: "", zh: "" },
        year: "2024",
        text: [text],
    });

    it("收着也查得到，位置按它的标题算", async () => {
        await open(
            [
                para("loss first"),
                { type: "references", id: "refs" } as DocBlock,
                para("loss last"),
            ],
            "zh",
            [reference(1, "On loss."), reference(2, "More loss.")],
        );
        expect(find("loss")).toBe("1/4");
        again("loss");
        const { startContainer } = marks.now()!;
        expect(startContainer.parentElement!.closest("details")).toBeTruthy();
    });
});

describe("颜色", () => {
    /** 样式表里这一条写的底色和字色 */
    const colors = (selector: string) => {
        const rule = css.split(`${selector} {`)[1].split("}")[0];
        const read = (name: string) =>
            colorOf(new RegExp(`(?:^|\\s)${name}: ([^;]+);`).exec(rule)![1]);
        return { back: read("background-color"), ink: read("color") };
    };
    const NIGHT = '[data-page-theme="dark"] .read-page';

    it.each([["白纸", null], ...Object.entries(PAPER_THEMES)] as const)(
        "%s 上命中的字看得清，停着的那一处认得出",
        (_, paper) => {
            const { scheme, style } = readerPalette(paper);
            const night = scheme === "dark";
            const all = colors(
                `${night ? NIGHT : ".read-page"} ::highlight(read-find)`,
            );
            const now = colors(`${NIGHT} ::highlight(read-find-now)`);
            const sheet = colorOf(style["--page-bg-color"]);
            for (const { back, ink } of [all, now])
                expect(contrast(ink, back)).toBeGreaterThanOrEqual(4.5);
            // 色弱的人也分得出；黑白相差 100
            expect(apart(all.back, sheet).weak).toBeGreaterThan(12);
            expect(apart(now.back, all.back).weak).toBeGreaterThan(12);
        },
    );
});
