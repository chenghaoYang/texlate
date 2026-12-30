// @vitest-environment jsdom
// 阅读页登记到命令表的动作：按键、菜单和面板执行的是同一条，没准备好时一条也没有。

import { afterEach, describe, expect, it, vi } from "vitest";
import { createRoot, createSignal } from "solid-js";
import { COMMANDS } from "../reader/cmd/hints";
import { providePageCommands, zoomStep } from "../reader/cmd/pageCommands";
import type { Mode } from "../reader/chrome/Toolbar";
import type { NavController } from "../reader/state/navController";
import type { ReaderStore } from "../reader/state/readerStore";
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

function open(arxivId = "2601.00001") {
    const [mode, setMode] = createSignal<Mode>("split");
    const [zoom, setZoom] = createSignal("page-width");
    const [syncing, setSync] = createSignal(true);
    const [ready, setReady] = createSignal(true);
    const openFind = vi.fn();
    const stepPage = vi.fn();
    const store = {
        mode,
        zoom,
        syncing,
        task: () => ({ arxiv_id: arxivId }),
        active: () => "original",
        handles: () => ({ original: { openFind } }),
    } as unknown as ReaderStore;
    const nav = {
        planModeChange: setMode,
        applyZoom: setZoom,
        setSync,
        stepPage,
    } as unknown as NavController;
    stop = createRoot((dispose) => {
        bindCommandKeys();
        providePageCommands(store, nav, ready);
        return dispose;
    });
    return { mode, zoom, syncing, setReady, openFind, stepPage };
}

describe("阅读页的命令", () => {
    it("数字键换视图，正在用的那种打勾", () => {
        const page = open();
        press({ key: "2" });
        expect(page.mode()).toBe("translated");
        expect(named("reader-translated")?.checked).toBe(true);
        press({ key: "4" });
        expect(page.mode()).toBe("guide");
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

    it("没有 arXiv 编号的论文不给导读", () => {
        const page = open("");
        expect(named("reader-guide")).toBeUndefined();
        press({ key: "4" });
        expect(page.mode()).toBe("split");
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
        expect(page.zoom()).toBe("125%");
        press({ key: "+", shiftKey: true });
        expect(page.zoom()).toBe("150%");
        press({ key: "-" });
        expect(page.zoom()).toBe("125%");
        const input = document.createElement("input");
        document.body.append(input);
        press({ key: "0" }, input);
        expect(page.zoom()).toBe("125%");
        press({ key: "0", metaKey: true }, input);
        expect(page.zoom()).toBe("page-width");
    });

    it("⌘F 打开当前这一栏的查找条；导读里没有可查的，交还给浏览器", () => {
        const page = open();
        expect(press({ key: "f", metaKey: true })).toBe(false);
        expect(page.openFind).toHaveBeenCalledOnce();
        press({ key: "4" });
        expect(press({ key: "f", metaKey: true })).toBe(true);
    });

    it("还在翻译或打不开时，一条命令也没有", () => {
        const page = open();
        page.setReady(false);
        expect(commands()).toEqual([]);
        expect(commandSets().flatMap((set) => set.hints ?? [])).toEqual([]);
    });
});

describe("缩放档位", () => {
    it.each([
        ["100%", 1, "125%"],
        ["100%", -1, "75%"],
        ["110%", 1, "125%"],
        ["110%", -1, "100%"],
        ["200%", 1, "200%"],
        ["50%", -1, "50%"],
        ["page-fit", 1, "125%"],
    ] as const)("从 %s 走 %i 档到 %s", (from, by, to) => {
        expect(zoomStep(from, by)).toBe(to);
    });
});
