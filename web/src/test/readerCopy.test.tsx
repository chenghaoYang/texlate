// @vitest-environment jsdom
// 从阅读器里复制出去的东西：段落之间空一行，公式写成 TeX，没有占位符。按 C、按 ⌘C、
// 右键菜单和选区旁边的浮动条，都从真的阅读器里走一遍。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
    localStorage.setItem("texlate-lang", "zh");
    return {
        snapshot: vi.fn(),
        files: vi.fn(),
        reader: vi.fn(),
        putPosition: vi.fn(),
        openTaskEvents: vi.fn(),
        readingDocument: vi.fn(),
        taskLatex: vi.fn(),
    };
});
vi.mock("../api/client", async (original) =>
    (await import("./_taskkit")).clientModuleMock(original, mocks),
);

import type { DocBlock, DocInline } from "../api/client";
import ReaderShell from "../reader/ReaderShell";
import { clearReadingCacheForTest } from "../reader/state/readerStore";
import { resetRouterForTest } from "../router";
import { taskStore } from "../stores/tasks";
import { toast } from "../stores/toastStore";
import { $$, choose, press, text } from "./_dom";
import { resetReaderMocks, row, textPaper, type Row } from "./_readerkit";
import { flush } from "./_taskkit";
import { mountToBody } from "./helpers";

const TID = "t_copy";
const LOADING = { timeout: 4000 };
const square: DocInline = { type: "math", tex: "x^2" };
const ROWS: Row[] = [
    { en: ["Let ", square, " be small."], zh: ["设 ", square, " 很小。"] },
    row("Next one.", "下一段。"),
    // 论文自己起的名字写成宏，对照文件里只剩占位符，重排稿里是展开后的
    row("[[CMD_1]] is fast.", "[[CMD_1]] 很快。"),
];
const DISPLAY = {
    type: "display",
    env: "equation",
    rows: [{ tex: "E = mc^2", number: "1" }],
} as DocInline;
const para = (seq: number, { en, zh }: Row): DocBlock =>
    ({ type: "para", id: `b${seq}`, text: { seq, en, zh } }) as DocBlock;
/** 阅读的先后和编号的先后不一样，真的论文大多如此 */
const BLOCKS: DocBlock[] = [
    para(1, ROWS[1]),
    para(0, {
        en: [...ROWS[0].en, DISPLAY, "Done."],
        zh: [...ROWS[0].zh, DISPLAY, "完。"],
    }),
    para(2, row("MARS is fast.", "MARS 很快。")),
];

let written: string[] = [];

async function open(mode: "split" | "reading", blocks = BLOCKS) {
    textPaper(mocks, TID, ROWS, { reading: { mode, sync: false } }, blocks);
    mountToBody(() => <ReaderShell taskId={TID} />);
    await vi.waitFor(() => {
        if (mode === "reading") expect($$(".read-page.ready")).toHaveLength(1);
        else expect($$(".pane-html [data-chunk]")).toHaveLength(6);
    }, LOADING);
    await vi.waitFor(() => expect(mocks.readingDocument).toHaveBeenCalled());
    // 复制用的那一包代码在重排稿到了之后才取
    await vi.dynamicImportSettled();
    await flush();
}

/** 重排里写着译文的几截，按阅读的先后 */
const lines = () => $$(".read-body [data-side=translated]");
function select(from: Node, to: Node) {
    document
        .getSelection()!
        .setBaseAndExtent(from, 0, to, to.childNodes.length);
    document.dispatchEvent(new Event("selectionchange"));
}
/** 系统的 ⌘C：浏览器发一个 `copy` 事件，页面可以自己放进去要复制的内容 */
function systemCopy(at: Element): string | undefined {
    let taken: string | undefined;
    const event = Object.assign(
        new Event("copy", { bubbles: true, cancelable: true }),
        { clipboardData: { setData: (_: string, it: string) => (taken = it) } },
    );
    at.dispatchEvent(event);
    return event.defaultPrevented ? taken : undefined;
}
async function rightClick(at: Element, item: string) {
    at.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
    );
    await flush();
    await choose(item);
}

/** 整段要等重排稿读来才写进剪贴板 */
const copied = (count: number) =>
    vi.waitFor(() => expect(written).toHaveLength(count));

beforeEach(() => {
    clearReadingCacheForTest();
    written = [];
    window.location.hash = `#/reader/${TID}`;
    resetRouterForTest();
    resetReaderMocks(mocks, TID);
    mocks.taskLatex.mockResolvedValue({ latex: "\\section{A}", chunks: 2 });
    // 浮动条要量选区在哪里，jsdom 不做布局
    const rect = { left: 9, top: 99, right: 60, bottom: 120, width: 51 };
    Element.prototype.checkVisibility = function () {
        return !this.matches("[hidden]");
    };
    Object.assign(Range.prototype, {
        getClientRects: () => [rect],
        getBoundingClientRect: () => rect,
    });
    Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: async (it: string) => void written.push(it) },
    });
});
afterEach(() => {
    document.getSelection()?.removeAllRanges();
    taskStore.unwatch(TID);
    toast.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("重排里选中文字", () => {
    it("按 C 和按 ⌘C 得到同一份：段落之间空一行，公式只写一次，写成 TeX", async () => {
        await open("reading");
        select(lines()[0], lines()[1]);
        press("c");
        await copied(1);
        expect(written).toEqual(["下一段。\n\n设 $x^2$ 很小。"]);
        expect(systemCopy(lines()[0])).toBe(written[0]);
    });

    it("在搜索框里按 ⌘C 归输入框", async () => {
        await open("reading");
        select(lines()[0], lines()[1]);
        const input = document.createElement("input");
        $$(".panes")[0].append(input);
        expect(systemCopy(input)).toBeUndefined();
    });

    it("浮动条：双语对照一段一段排，LaTeX 只取选到的那几段", async () => {
        await open("reading");
        select(lines()[0], lines().at(-1)!);
        await vi.waitFor(() => expect($$(".floatbar button")).not.toEqual([]));
        await choose("复制双语对照", $$(".floatbar")[0]);
        await copied(1);
        const passages = written[0].split("\n\n");
        expect(passages.slice(0, 2)).toEqual(["Next one.", "下一段。"]);
        expect(passages.slice(-2)).toEqual(["MARS is fast.", "MARS 很快。"]);
        await choose("复制LaTeX", $$(".floatbar")[0]);
        await copied(2);
        expect(mocks.taskLatex).toHaveBeenCalledWith(TID, {
            seqs: [1, 0, 2],
            mode: "whole",
        });
        expect(written[1]).toBe("\\section{A}");
    });
});

describe("右键复制一段", () => {
    it("译文、原文和双语都是整段，独占一行的公式也在里面", async () => {
        await open("reading");
        const zh = "设 $x^2$ 很小。\n$$E = mc^2 \\tag{1}$$\n完。";
        const en = "Let $x^2$ be small.\n$$E = mc^2 \\tag{1}$$\nDone.";
        await rightClick(lines()[1], "复制译文");
        await copied(1);
        await rightClick(lines()[1], "复制原文");
        await copied(2);
        await rightClick(lines()[1], "复制双语段");
        await copied(3);
        expect(written).toEqual([zh, en, `${en}\n\n${zh}`]);
        // 点在公式上，说的也是这一段
        await rightClick($$(".read-math")[0], "复制译文");
        await copied(4);
        expect(written.at(-1)).toBe(zh);
    });

    it("左右对照里也一样，论文自己的宏写成展开后的样子", async () => {
        await open("split");
        const named = $$(".pane-html[data-side=translated] [data-chunk='2']");
        expect(text(named[0])).not.toContain("MARS");
        await rightClick(named[0], "复制双语段");
        await copied(1);
        expect(written).toEqual(["MARS is fast.\n\nMARS 很快。"]);
    });

    it("重排稿里没有的那一段，照着这一栏里排好的写", async () => {
        await open("split", [BLOCKS[0]]);
        const [first] = $$(".pane-html[data-side=translated] [data-chunk='0']");
        await rightClick(first, "复制译文");
        await copied(1);
        expect(written).toEqual(["设 $x^2$ 很小。"]);
    });
});
