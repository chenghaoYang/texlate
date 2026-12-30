// @vitest-environment jsdom
// 在真的窗格里读一篇：离开时存下读到哪里，换视图后按键归露出来的那一页，重排稿没取到、
// 没排好时怎么办，压在纸上的东西随纸取色。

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
vi.mock("../insight/Insight", () => ({ default: () => null }));

import { ApiError, type DocBlock } from "../api/client";
import { setColumnOpen } from "../insight/column";
import { resetRouterForTest } from "../router";
import ReaderShell from "../reader/ReaderShell";
import { s } from "../reader/chrome/strings";
import { rd } from "../reader/reading/strings";
import { clearReadingCacheForTest } from "../reader/state/readerStore";
import { lastView } from "../reader/state/views";
import { taskStore } from "../stores/tasks";
import { paperTheme, uiTheme } from "../theme/preferences";
import { $$, choose, press, text } from "./_dom";
import { pdfInfo, resetReaderMocks, row, textPaper } from "./_readerkit";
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
/** 左右两栏里露出来的 */
const shownPanes = () =>
    $$(".pane-slot")
        .filter((slot) => slot.style.display !== "none")
        .map((slot) => slot.querySelector<HTMLElement>(".pane")?.dataset.side);
/** 重排那一页第一次用到时才加载，机器忙的时候不止一秒 */
const LOADING = { timeout: 4000 };
const laidOut = () =>
    vi.waitFor(() => {
        expect(text($$(".read-body")[0])).toContain("石头不动");
        expect($$(".read-page.ready")).toHaveLength(1);
    }, LOADING);

async function open(mode: "split" | "reading", blocks?: DocBlock[]) {
    textPaper(mocks, TID, ROWS, { reading: { mode, sync: false } }, blocks);
    mountToBody(() => <ReaderShell taskId={TID} />);
    if (mode === "reading") await laidOut();
    else
        await vi.waitFor(() =>
            expect($$(".pane-html [data-chunk]")).toHaveLength(6),
        );
    mocks.putPosition.mockClear();
}

beforeEach(() => {
    clearReadingCacheForTest();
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
    /** 离开时存下的位置；停留的时长另外报，不算在内 */
    const saved = () => {
        unmountLast();
        return mocks.putPosition.mock.calls
            .map(([, state]) => state)
            .filter((state) => !state.seconds);
    };
    const leaves = () => {
        const [state, ...more] = saved();
        expect(more).toEqual([]);
        return state;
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
        scroller().scrollTop = 300;
        scroller().dispatchEvent(new Event("scroll"));
        const { mode, spot } = leaves();
        expect(mode).toBe("reading");
        expect(spot.block).toBeTruthy();
    });

    it("没有动过就不再存一次", async () => {
        await open("split");
        expect(saved()).toEqual([]);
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

describe("没有取到重排稿", () => {
    const fails = async (error: Error) => {
        textPaper(mocks, TID, ROWS, { reading: { mode: "reading" } });
        mocks.readingDocument.mockRejectedValueOnce(error);
        mountToBody(() => <ReaderShell taskId={TID} />);
        const said = () => expect($$(".read-stop")).toHaveLength(1);
        await vi.waitFor(said, LOADING);
        return text($$(".read-stop h2")[0]);
    };

    it("服务没有回应时说明原因，点「再试一次」就排好", async () => {
        expect(await fails(new TypeError("Load failed"))).toBe(rd.unreachable);
        await choose(rd.again);
        await laidOut();
        expect($$(".read-stop")).toHaveLength(0);
    });

    it("排的时候出了错，先去看对照，回来时会再取一次", async () => {
        expect(await fails(new ApiError(500, "boom"))).toBe(rd.failed);
        await choose(rd.toSplit);
        expect(shownPanes()).toEqual(["original", "translated"]);
        await choose(s.short.reading);
        await laidOut();
        expect(mocks.readingDocument).toHaveBeenCalledTimes(2);
    });

    it("没有源码的不给「再试一次」", async () => {
        const none = new ApiError(404, "no source", "no_latex_source");
        expect(await fails(none)).toBe(rd.noSource);
        expect($$(".read-stop button").map(text)).toEqual([rd.toSplit]);
    });
});

describe("重排里有一段没排出来", () => {
    const whole = (seq: number): DocBlock => ({
        type: "para",
        id: `b${seq}`,
        text: { seq, ...ROWS[seq] },
    });
    const strange = {
        type: "float",
        id: "b1",
        kind: "prompt",
        number: "1",
        caption: { seq: 1, ...ROWS[1] },
        blocks: [],
    } as unknown as DocBlock;
    const begin = () => open("reading", [whole(0), strange, whole(2)]);

    beforeEach(() => {
        vi.spyOn(console, "error").mockImplementation(() => {});
    });

    it("点「看原文」换到左右对照", async () => {
        await begin();
        await choose(rd.toOriginal);
        expect(shownPanes()).toEqual(["original", "translated"]);
    });

    it("窗口放不下两栏时只看原文", async () => {
        await begin();
        vi.stubGlobal("matchMedia", () => ({ matches: true }));
        await choose(rd.toOriginal);
        expect(shownPanes()).toEqual(["original"]);
    });
});

describe("纸与界面一深一浅", () => {
    /** 压在纸上的一块用纸的墨色；纸与界面不一样时，连描边也换过去 */
    const look = (selector: string) => {
        const [el] = $$(selector);
        if (!el.classList.contains("on-paper")) return "界面";
        return el.dataset.theme ?? "同界面";
    };
    const looks = () => [look(".rd-bar"), look(".panes")];

    beforeEach(() => uiTheme.set("light"));
    afterEach(() => {
        for (const scheme of ["dark", "light"] as const) {
            uiTheme.set(scheme);
            paperTheme.set("auto");
        }
        setColumnOpen(false);
    });

    it("压在纸上的工具栏和窗格随纸走，不看界面外观", async () => {
        paperTheme.set("night");
        await open("reading");
        expect(looks()).toEqual(["dark", "dark"]);
        paperTheme.set("sepia");
        expect(looks()).toEqual(["同界面", "同界面"]);
        uiTheme.set("dark");
        paperTheme.set("none");
        expect(looks()).toEqual(["light", "light"]);
    });

    it("看 PDF 时工具栏用界面的颜色，精读整页连同工具栏都是纸", async () => {
        paperTheme.set("night");
        mocks.reader.mockResolvedValue(
            pdfInfo(TID, { reading: { mode: "split" } }),
        );
        mountToBody(() => <ReaderShell taskId={TID} />);
        await vi.waitFor(() => expect($$(".pane-slot")).toHaveLength(2));
        expect(looks()).toEqual(["界面", "dark"]);
        expect($$(".panes.sheet")).toEqual([]);
        await choose(s.short.insight);
        expect(looks()).toEqual(["dark", "dark"]);
        expect($$(".panes.sheet")).toHaveLength(1);
        paperTheme.set("sepia");
        expect(looks()).toEqual(["同界面", "同界面"]);
    });

    it("原文旁边的精读栏也印在纸上，工具栏不再盖着正文，颜色不变", async () => {
        paperTheme.set("night");
        textPaper(mocks, TID, ROWS, {
            view: "pdf",
            reading: { mode: "reading" },
        });
        mountToBody(() => <ReaderShell taskId={TID} />);
        await laidOut();
        const over = () => $$(".reader")[0].dataset.over !== undefined;
        expect(over()).toBe(true);
        setColumnOpen(true);
        expect(over()).toBe(false);
        expect([...looks(), look(".insight-column")]).toEqual([
            "dark",
            "dark",
            "dark",
        ]);
    });
});
