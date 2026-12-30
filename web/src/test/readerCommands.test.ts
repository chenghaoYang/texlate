// @vitest-environment jsdom
// 阅读页登记到命令表的动作：按键、菜单和面板执行的是同一条，没准备好时一条也没有。

import { afterEach, describe, expect, it, vi } from "vitest";
import { createRoot, createSignal } from "solid-js";
import { readerActions, type Chrome } from "../reader/chrome/actions";
import type { PdfTools } from "../reader/chrome/pdfTools";
import { COMMANDS } from "../reader/cmd/hints";
import { providePageCommands } from "../reader/cmd/pageCommands";
import { zoomStep } from "../reader/logic/paneUtils";
import type { CommandBus } from "../reader/state/commandBus";
import type { NavController } from "../reader/state/navController";
import type { ReaderStore } from "../reader/state/readerStore";
import type { Mode } from "../reader/state/views";
import { resetRouterForTest } from "../router";
import { PAGE_KEYS } from "../shell/pageKeys";
import { provideReadingPaper } from "../shell/reading";
import { taskStore } from "../stores/tasks";
import { bindCommandKeys, commandSets } from "../ui/commands";
import { unbound, unlisted } from "./_keys";
import { snap } from "./fakes";

const press = (init: KeyboardEventInit, target: Element = document.body) =>
    target.dispatchEvent(
        new KeyboardEvent("keydown", {
            bubbles: true,
            cancelable: true,
            ...init,
        }),
    );
const commands = () => commandSets().flatMap((set) => set.commands);
const named = (id: string) => commands().find((command) => command.id === id);

let stop: () => void;
afterEach(() => {
    stop();
    document.body.innerHTML = "";
});

const ALL: Mode[] = ["original", "translated", "split", "reading", "insight"];

function open(views = ALL) {
    const [mode, setMode] = createSignal<Mode>("split");
    const [syncing, setSync] = createSignal(true);
    const [hasPaper, setHasPaper] = createSignal(true);
    const [shown, setShown] = createSignal(views);
    const openFind = vi.fn();
    const stepPage = vi.fn();
    const stepZoom = vi.fn();
    const applyZoom = vi.fn();
    const openPanel = vi.fn();
    const store = {
        taskId: () => "t1",
        task: () => ({ task_id: "t1", arxiv_id: "2612.00001" }),
        mode,
        syncing,
        views: shown,
        hasPaper,
        active: () => "original",
        shouldLoadSecondary: () => false,
        downloads: () => [{ label: "译文 PDF", url: "/api/files/t1/zh.pdf" }],
        canShare: () => true,
        resultStatus: () => null,
        retry: { retrying: () => false, run: vi.fn() },
    } as unknown as ReaderStore;
    const nav = {
        planModeChange: setMode,
        setSync,
        stepPage,
        stepZoom,
        applyZoom,
    } as unknown as NavController;
    const cmd = { refsTotal: () => 12 } as unknown as CommandBus;
    const tools = {
        visible: () => mode() === "split",
        drawer: () => undefined,
        annotating: () => false,
        annotated: () => [],
        pane: () => undefined,
    } as unknown as PdfTools;
    stop = createRoot((dispose) => {
        bindCommandKeys();
        const actions = readerActions({
            store,
            nav,
            cmd,
            tools,
            overview: () => undefined,
            open: openPanel,
            anchor: () => document.body,
        } satisfies Chrome);
        providePageCommands(store, nav, actions.commands, openFind);
        return dispose;
    });
    return {
        mode,
        syncing,
        setHasPaper,
        setShown,
        openFind,
        stepPage,
        stepZoom,
        applyZoom,
        openPanel,
    };
}

describe("阅读页的命令", () => {
    it("数字键换视图，正在用的那种打勾", () => {
        const page = open();
        press({ key: "2" });
        expect(page.mode()).toBe("translated");
        expect(named("reader-translated")?.checked).toBe(true);
        press({ key: "4" });
        expect(page.mode()).toBe("reading");
    });

    it("能按的键都列在设置里", () => {
        open();
        expect(unlisted("reader")).toEqual([]);
        expect(unbound(COMMANDS)).toEqual([]);
    });

    it("对正在读的这篇论文能按的键也列在设置里", () => {
        taskStore.upsert(snap("t1", { arxiv_id: "2601.00001" }));
        location.hash = "#/reader/t1";
        resetRouterForTest();
        stop = createRoot((dispose) => {
            provideReadingPaper();
            return dispose;
        });
        const paper = PAGE_KEYS.reader.commands.slice(COMMANDS.length + 1);
        expect(paper.flatMap((row) => row.keys)).toEqual(["E", "G", "⇧⌘C"]);
        expect(unlisted("reader")).toEqual([]);
        expect(unbound(paper)).toEqual([]);
        location.hash = "";
        resetRouterForTest();
    });

    it("没有内容的视图不出现，数字跟着往前补", () => {
        const page = open(["translated", "insight"]);
        expect(named("reader-reading")).toBeUndefined();
        press({ key: "2" });
        expect(page.mode()).toBe("insight");
        press({ key: "4" });
        expect(page.mode()).toBe("insight");
    });

    it("只有一个视图时没得换", () => {
        open(["translated"]);
        expect(named("reader-translated")).toBeUndefined();
    });

    it("S 开关同步滚动，只在左右对照时有用", () => {
        const page = open();
        press({ key: "s" });
        expect(page.syncing()).toBe(false);
        press({ key: "1" });
        press({ key: "s" });
        expect(page.syncing()).toBe(false);
    });

    it("方括号翻页，按住可以连着翻", () => {
        const page = open();
        for (const repeat of [false, true, true]) press({ key: "]", repeat });
        press({ key: "[" });
        expect(page.stepPage.mock.calls).toEqual([[1], [1], [1], [-1]]);
    });

    it("⌘+ 与单按 + 都放大，在输入框里只有 ⌘+ 管用", () => {
        const page = open();
        press({ key: "=", metaKey: true });
        press({ key: "+", shiftKey: true });
        press({ key: "-" });
        expect(page.stepZoom.mock.calls).toEqual([[1], [1], [-1]]);
        const input = document.createElement("input");
        document.body.append(input);
        press({ key: "0" }, input);
        expect(page.applyZoom).not.toHaveBeenCalled();
        press({ key: "0", metaKey: true }, input);
        expect(page.applyZoom).toHaveBeenCalledWith("page-width");
    });

    it("⌘F 和 / 打开查找条，重排页也有；精读页没有，交还给浏览器", () => {
        const page = open();
        expect(press({ key: "/" })).toBe(false);
        expect(page.openFind).toHaveBeenCalledOnce();
        page.openFind.mockClear();
        expect(press({ key: "f", metaKey: true })).toBe(false);
        expect(page.openFind).toHaveBeenCalledOnce();
        page.openFind.mockClear();
        press({ key: "4" });
        expect(press({ key: "f", metaKey: true })).toBe(false);
        press({ key: "]" });
        press({ key: "5" });
        expect(press({ key: "f", metaKey: true })).toBe(true);
        press({ key: "]" });
        expect(page.openFind).toHaveBeenCalledOnce();
        expect(page.stepPage).not.toHaveBeenCalled();
    });

    it("「…」里的每一样在命令表里也有，⌘I 打开译文信息", () => {
        const page = open();
        for (const id of [
            "reader-sync",
            "reader-swap",
            "reader-thumbs",
            "reader-outline",
            "reader-annotate",
            "reader-bookmarks",
            "reader-references",
            "reader-arxiv",
            "reader-download",
            "reader-share",
            "reader-facts",
        ])
            expect(named(id), id).toBeDefined();
        press({ key: "i", metaKey: true });
        expect(page.openPanel).toHaveBeenCalledWith("facts");
    });

    it("还在翻译时只剩换视图和几样与译稿无关的，翻页、缩放、查找都没有", () => {
        const page = open();
        page.setHasPaper(false);
        page.setShown(["translated", "insight"]);
        expect(named("reader-insight")).toBeDefined();
        for (const id of ["reader-find", "reader-next", "reader-zoom-in"])
            expect(named(id), id).toBeUndefined();
        expect(commandSets().flatMap((set) => set.hints ?? [])).toEqual([]);
    });
});

describe("缩放档位", () => {
    it.each([
        ["100%", 1, "125%"],
        ["100%", -1, "75%"],
        ["110%", 1, "125%"],
        ["110%", -1, "100%"],
        ["400%", 1, "400%"],
        ["50%", -1, "50%"],
    ] as const)("从 %s 走 %i 档到 %s", (from, by, to) => {
        expect(zoomStep(from, by)).toBe(to);
    });

    it("「适合宽度」从此刻实际的大小算起", () => {
        expect(zoomStep("page-width", 1, { now: 163 })).toBe("200%");
        expect(zoomStep("page-width", -1, { now: 163 })).toBe("150%");
    });

    it("放大的是字时到两倍为止", () => {
        expect(zoomStep("200%", 1, { most: 200 })).toBe("200%");
    });
});
