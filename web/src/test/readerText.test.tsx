// @vitest-environment jsdom
// 在真的窗格里读一篇：离开时存下读到哪里，换视图后按键归露出来的那一页。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

import { resetRouterForTest } from "../router";
import ReaderShell from "../reader/ReaderShell";
import { s } from "../reader/chrome/strings";
import { lastView } from "../reader/state/views";
import { taskStore } from "../stores/tasks";
import { $$, choose, press, text } from "./_dom";
import { resetReaderMocks, row, textPaper } from "./_readerkit";
import { mountToBody, unmountLast } from "./helpers";

const TID = "t_text";
const ROWS = [
    row("Trees grow.", "树会生长。"),
    row("Rivers run.", "河会流动。"),
    row("Stones stay.", "石头不动。"),
];

const pane = (side: "original" | "translated") =>
    $$(`.pane-html[data-side="${side}"]`)[0];
const scroller = () => $$(".read-scroll")[0];
const laidOut = () =>
    vi.waitFor(() => {
        expect(text($$(".read-body")[0])).toContain("石头不动");
        expect($$(".read-page.ready")).toHaveLength(1);
    });

async function open(mode: "split" | "reading") {
    textPaper(mocks, TID, ROWS, { reading: { mode, sync: false } });
    mountToBody(() => <ReaderShell taskId={TID} />);
    if (mode === "reading") await laidOut();
    else
        await vi.waitFor(() =>
            expect($$(".pane-html [data-chunk]")).toHaveLength(6),
        );
    mocks.putPosition.mockClear();
}

beforeEach(() => {
    localStorage.clear();
    window.location.hash = `#/reader/${TID}`;
    resetRouterForTest();
    resetReaderMocks(mocks, TID);
});
afterEach(() => {
    lastView.set("split");
    taskStore.unwatch(TID);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("刚滚动完就离开", () => {
    const leaves = () => {
        unmountLast();
        expect(mocks.putPosition).toHaveBeenCalledOnce();
        return mocks.putPosition.mock.lastCall![1];
    };

    it("左右对照里读到的地方存下来", async () => {
        await open("split");
        pane("translated").dispatchEvent(new Event("scroll"));
        expect(Object.keys(leaves().positions).sort()).toEqual([
            "original",
            "translated",
        ]);
    });

    it("重排里读到的地方存下来", async () => {
        await open("reading");
        scroller().dispatchEvent(new Event("scroll"));
        const { mode, spot } = leaves();
        expect(mode).toBe("reading");
        expect(spot.block).toBeTruthy();
    });

    it("没有动过就不再存一次", async () => {
        await open("split");
        unmountLast();
        expect(mocks.putPosition).not.toHaveBeenCalled();
    });
});

describe("逐句阅读时换视图", () => {
    /** 这一页没有用掉这个键，浏览器会照常滚动 */
    const free = (key: string) => {
        const event = new KeyboardEvent("keydown", {
            key,
            bubbles: true,
            cancelable: true,
        });
        (document.activeElement ?? document.body).dispatchEvent(event);
        return !event.defaultPrevented;
    };
    const begin = async () => {
        await open("split");
        pane("translated").focus();
        press("v");
        expect($$(".cursor-on")).toHaveLength(1);
    };

    it("那一栏藏起来之后，方向键和回车归露出来的这一页", async () => {
        await begin();
        await choose(s.short.reading);
        await laidOut();
        expect(["ArrowDown", "End", "Enter"].map(free)).toEqual([
            true,
            true,
            true,
        ]);
        expect($$(".cursor-on")).toHaveLength(0);
    });

    it("那一栏还看得见时接着逐句读", async () => {
        await begin();
        await choose(s.short.translated);
        expect(free("ArrowDown")).toBe(false);
        expect($$(".cursor-on")).toHaveLength(1);
    });
});
