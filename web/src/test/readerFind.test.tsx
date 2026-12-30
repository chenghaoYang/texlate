// @vitest-environment jsdom
// 在真的阅读器里查找重排的正文：快捷键打开它自己的查找条，Esc 关上，换视图时收起，只在原文里
// 有的词也找得到对应的译文。jsdom 没有系统的高亮，看的是垫在文字下面的色块。

import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    snapshot: vi.fn(),
    files: vi.fn(),
    reader: vi.fn(),
    putPosition: vi.fn(),
    openTaskEvents: vi.fn(),
    readingDocument: vi.fn(),
}));
vi.mock("../api/client", async (original) =>
    (await import("./_taskkit")).clientModuleMock(original, mocks),
);
vi.mock("../reader/panes/PdfPane", async () => ({
    default: (await import("./_readerkit")).mkPaneStub("pdf-pane-stub"),
}));
vi.mock("../insight/Insight", () => ({ default: () => null }));

import ReaderShell from "../reader/ReaderShell";
import { s } from "../reader/chrome/strings";
import { lastView } from "../reader/state/views";
import { resetRouterForTest } from "../router";
import { taskStore } from "../stores/tasks";
import { $$, choose, press, text, type } from "./_dom";
import { dropLines, stubLines } from "./_findkit";
import { resetReaderMocks, row, textPaper } from "./_readerkit";
import { mountToBody } from "./helpers";

const TID = "t_find";
const ROWS = [
    row("Trees grow.", "树会生长。"),
    row("Rivers run.", "河会流动，树也在。"),
];
const INPUT = ".pane-reading .fb-input";
const count = () => text($$(".pane-reading .fb-count")[0]);
const open = async () => {
    press("f", { ctrlKey: true });
    await vi.waitFor(() => expect(document.activeElement).toBe($$(INPUT)[0]));
};
const closed = () => {
    expect($$(".pane-reading .findbar")).toHaveLength(0);
    expect($$(".read-hits")).toHaveLength(0);
};

beforeEach(async () => {
    localStorage.clear();
    window.location.hash = `#/reader/${TID}`;
    resetRouterForTest();
    resetReaderMocks(mocks, TID);
    document.head.innerHTML = `<style>
        [data-view="zh"] .read-pair > [lang="en"] { display: none }
    </style>`;
    textPaper(mocks, TID, ROWS, { reading: { mode: "reading", sync: false } });
    mountToBody(() => <ReaderShell taskId={TID} />);
    await vi.waitFor(
        () => expect($$(".read-page.ready .read-p")).toHaveLength(2),
        { timeout: 4000 },
    );
    stubLines(() => $$(".read-scroll")[0]);
});
afterEach(() => {
    dropLines();
    document.head.replaceChildren();
    lastView.set("split");
    taskStore.unwatch(TID);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

it("Ctrl+F 打开，打字、回车都管用，Esc 关上", async () => {
    await open();
    await type(INPUT, "树");
    await vi.waitFor(() => expect(count()).toBe("1/2"));
    press("Enter");
    expect(count()).toBe("2/2");
    expect($$(".read-hits > .now")).toHaveLength(1);
    press("Escape");
    closed();
});

it("只在原文里有的词，停在对应的译文上", async () => {
    await open();
    await type(INPUT, "rivers");
    await vi.waitFor(() => expect(count()).toBe("1/1"));
    expect($$(".fb-note")).toHaveLength(1);
});

it("换到左右对照就收起，标记一起撤掉", async () => {
    await open();
    await type(INPUT, "树");
    await vi.waitFor(() => expect($$(".read-hits > i")).not.toHaveLength(0));
    await choose(s.short.split);
    closed();
});
