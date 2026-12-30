// @vitest-environment jsdom
// 与 Mac 应用的往来：菜单栏内容、点菜单、交来的文件、角标。

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, createSignal } from "solid-js";
import { GLYPHS } from "../components/glyphs";
import { dragged, setDragged, takeFiles, waitingFiles } from "../shell/inbox";
import { bindMac } from "../shell/mac";
import { findCommand, menuSummary } from "../shell/menubar";
import { resetRouterForTest, route } from "../router";
import { announceDone, showing } from "../stores/announce";
import { taskStore } from "../stores/tasks";
import { toast } from "../stores/toastStore";
import {
    closePalette,
    inParts,
    openPalette,
    palette,
    provideCommands,
    type Command,
} from "../ui/commands";
import { singleKeys } from "../ui/keys";
import { snap } from "./fakes";

const nothing = () => {};
const command = (id: string, more: Partial<Command> = {}): Command => ({
    id,
    label: id,
    run: nothing,
    ...more,
});

describe("菜单栏内容", () => {
    it("对论文做的归「论文」，其余默认归「显示」，有对象的写明是谁并排在前面", () => {
        const menus = menuSummary([
            {
                subject: "注意力机制",
                papers: ["task:a"],
                commands: [command("star"), command("open", { menu: "file" })],
            },
            {
                subject: "为什么要除以根号 d",
                commands: [command("stop")],
            },
            {
                commands: [
                    command("sort"),
                    command("go", { menu: "go" }),
                    command("hidden", { menu: false }),
                ],
            },
        ]);
        expect(
            menus.map((m) => [m.place, m.title, m.items.map((x) => x.id)]),
        ).toEqual([
            ["paper", "注意力机制", ["star"]],
            ["view", "为什么要除以根号 d", ["stop"]],
            ["file", undefined, ["open"]],
            ["view", undefined, ["sort"]],
            ["go", undefined, ["go"]],
        ]);
    });

    it("同一编号只留最近登记的，与快捷键一致", () => {
        const [first, ...rest] = menuSummary([
            { commands: [command("find", { label: "在本文中查找" })] },
            { commands: [command("find", { label: "查找" })] },
        ]);
        expect(first!.items[0]!.label).toBe("在本文中查找");
        expect(rest).toEqual([]);
    });

    it("分好段的命令在每段之间有分隔线，空的一段不留线", () => {
        const commands = inParts([
            [],
            [command("open"), command("peek")],
            [],
            [command("remove")],
        ]);
        expect(
            menuSummary([{ commands }])[0]!.items.map((item) => [
                item.id,
                !!item.divided,
            ]),
        ).toEqual([
            ["open", false],
            ["peek", false],
            ["remove", true],
        ]);
    });

    it("短名单展开成子菜单，不带省略号；其余下一层带，且不为此取数据", () => {
        const load = vi.fn(async () => []);
        const [menu] = menuSummary([
            {
                commands: [
                    command("look", {
                        label: "look…",
                        submenu: true,
                        children: () => [command("dark", { checked: true })],
                    }),
                    command("move", { children: load }),
                ],
            },
        ]);
        const [look, move] = menu!.items;
        expect(look!.label).toBe("look");
        expect(look!.items).toMatchObject([{ id: "dark", checked: true }]);
        expect(move!.label).toBe("move…");
        expect(move!.items).toBeUndefined();
        expect(load).not.toHaveBeenCalled();
    });

    it("系统画的字没有自动间隙：中文与字母、数字之间补上空格", () => {
        const [menu] = menuSummary([
            {
                subject: "给Transformer提速2倍",
                papers: ["task:a"],
                commands: [
                    command("pdf", { label: "打开PDF原文" }),
                    command("copy", {
                        label: "复制BibTeX",
                        children: () => [],
                    }),
                ],
            },
        ]);
        expect(menu!.title).toBe("给 Transformer 提速 2 倍");
        expect(menu!.items.map((item) => item.label)).toEqual([
            "打开 PDF 原文",
            "复制 BibTeX…",
        ]);
    });

    it("关掉单字母快捷键以后，菜单里不再写它们，带修饰键的照写", () => {
        const keys = () =>
            menuSummary([
                {
                    commands: [
                        command("star", { keys: "S" }),
                        command("peek", { keys: "␣" }),
                        command("info", { keys: "⌘I" }),
                    ],
                },
            ])[0]!.items.map((item) => item.keys);
        expect(keys()).toEqual(["S", "␣", "⌘I"]);
        singleKeys.set("off");
        expect(keys()).toEqual(["", "␣", "⌘I"]);
        singleKeys.set("on");
    });

    it("能按编号找到子菜单里的命令", () => {
        const dark = command("dark");
        const sets = [
            {
                commands: [
                    command("look", { submenu: true, children: () => [dark] }),
                ],
            },
        ];
        expect(findCommand(sets, "dark")).toBe(dark);
        expect(findCommand(sets, "none")).toBeUndefined();
    });

    it("网页的图标在系统菜单里都有对应的符号", () => {
        const table = readFileSync(
            resolve(process.cwd(), "../scripts/macos/app/MenuIcon.swift"),
            "utf8",
        );
        const native = new Set(
            [...table.matchAll(/"(\w+)": "/g)].map(([, name]) => name),
        );
        // 拖动把手不会出现在菜单里，GitHub 的标志系统里没有
        expect(Object.keys(GLYPHS).filter((name) => !native.has(name))).toEqual(
            ["drag", "github"],
        );
    });
});

describe("在 Mac 应用里", () => {
    const sent = vi.fn();
    /** 应用对下一条消息的答复 */
    let reply: unknown = null;
    let dispose: () => void;
    const last = (type: string) =>
        sent.mock.calls.map(([body]) => body).findLast((b) => b.type === type);
    const receive = (detail: object) =>
        window.dispatchEvent(new CustomEvent("texlate-mac", { detail }));
    const [starred, setStarred] = createSignal(false);
    const star = vi.fn();

    beforeEach(() => {
        window.location.hash = "#/tasks";
        resetRouterForTest();
        vi.stubGlobal("webkit", {
            messageHandlers: {
                shell: {
                    postMessage: (body: unknown) => {
                        sent(body);
                        return Promise.resolve(reply);
                    },
                },
            },
        });
        dispose = createRoot((off) => {
            provideCommands(() => ({
                commands: [
                    command("star", {
                        keys: "S",
                        checked: starred(),
                        run: star,
                    }),
                    command("move", { children: () => [command("a")] }),
                ],
            }));
            bindMac(document.documentElement);
            return off;
        });
    });
    afterEach(() => {
        dispose();
        closePalette();
        takeFiles();
        setStarred(false);
        toast.clear();
        reply = null;
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        sent.mockReset();
        star.mockReset();
    });

    it("命令变了就重发菜单，没变不重发", () => {
        const count = () =>
            sent.mock.calls.filter(([b]) => b.type === "menus").length;
        expect(last("menus").menus[0].items[0].checked).toBe(false);
        setStarred(true);
        expect(last("menus").menus[0].items[0].checked).toBe(true);
        const before = count();
        setStarred(true);
        expect(count()).toBe(before);
    });

    it("点菜单执行同一条命令；还有下一层的打开面板的那一层", () => {
        receive({ type: "command", id: "star" });
        expect(star).toHaveBeenCalledOnce();
        receive({ type: "command", id: "move" });
        expect(palette()?.at?.id).toBe("move");
    });

    it("命令面板开着时点菜单：先收起面板，焦点回到页面再执行", () => {
        openPalette();
        star.mockImplementation(() => expect(palette()).toBeUndefined());
        receive({ type: "command", id: "star" });
        expect(star).toHaveBeenCalledOnce();
    });

    it("开关单字母快捷键后，菜单栏跟着换", () => {
        singleKeys.set("off");
        expect(last("menus").menus[0].items[0].keys).toBe("");
        singleKeys.set("on");
        expect(last("menus").menus[0].items[0].keys).toBe("S");
    });

    it("光标在不在文字里随时告诉应用，输入框连同焦点一起撤下时也不例外", () => {
        const typing = () => last("typing").on;
        expect(typing()).toBe(false);
        const box = document.createElement("input");
        document.body.append(box);
        box.focus();
        expect(typing()).toBe(true);
        // 与 WebKit 一样，撤下有焦点的元素时没有失焦事件；松开按键时才知道
        box.remove();
        expect(typing()).toBe(true);
        document.body.dispatchEvent(
            new KeyboardEvent("keyup", { key: "Enter", bubbles: true }),
        );
        expect(typing()).toBe(false);
    });

    it("有文件拖到窗口上时，应用说有几个、几个能翻译", () => {
        receive({ type: "dragging", files: 3, usable: 2 });
        expect(dragged()).toMatchObject({ files: 3, usable: 2 });
        setDragged(undefined);
    });

    it("点通知直接到那一页", () => {
        receive({ type: "go", href: "#/reader/t1" });
        expect(route()).toEqual({ page: "reader", taskId: "t1" });
    });

    it("交来的文件送到翻译页，取走后不再等着", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => new Response("%PDF")),
        );
        receive({
            type: "files",
            files: [{ name: "论文.pdf", url: "texlate-file://1/" }],
        });
        await vi.waitFor(() => expect(waitingFiles()).toHaveLength(1));
        expect(route().page).toBe("home");
        expect(takeFiles()[0]!.name).toBe("论文.pdf");
        expect(waitingFiles()).toEqual([]);
    });

    it("几个文件里有读不到的：其余照常交，读不到的报出名字", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn(async (url: string) => {
                if (url.includes("bad")) throw new TypeError("Load failed");
                return new Response("%PDF");
            }),
        );
        const hand = (...names: string[]) =>
            receive({
                type: "files",
                files: names.map((name) => ({
                    name,
                    url: `texlate-file://${name}/`,
                })),
            });
        hand("a.pdf", "bad1.pdf", "b.pdf");
        await vi.waitFor(() => expect(toast.toasts()).toHaveLength(1));
        expect(takeFiles().map((file) => file.name)).toEqual([
            "a.pdf",
            "b.pdf",
        ]);
        expect(toast.toasts()[0]).toMatchObject({ kind: "err" });
        expect(toast.toasts()[0]!.text).toContain("“bad1.pdf”");
        toast.clear();

        // 一个都读不到时留在原来的页面上
        window.location.hash = "#/tasks";
        resetRouterForTest();
        hand("bad1", "bad2", "bad3", "bad4");
        await vi.waitFor(() => expect(toast.toasts()).toHaveLength(1));
        expect(route().page).toBe("tasks");
        expect(toast.toasts()[0]!.text).toContain("“bad3” and 1 more");
    });

    it("翻译结束时人在别的应用里：交给系统通知，点开直接到这篇", async () => {
        vi.spyOn(document, "hasFocus").mockReturnValue(false);
        reply = true;
        await announceDone(snap("t1", { status: "done", title: "注意力机制" }));
        expect(last("notify")).toMatchObject({
            body: "注意力机制",
            href: "#/reader/t1",
        });
        expect(toast.toasts()).toEqual([]);
    });

    it("系统没有发出通知时改用提示条，不会悄悄没了下文", async () => {
        vi.spyOn(document, "hasFocus").mockReturnValue(false);
        reply = false;
        await announceDone(snap("t1", { status: "fault", title: "一篇" }));
        expect(toast.toasts()).toMatchObject([
            { kind: "err", action: { href: "#/reader/t1" } },
        ]);
    });

    it("人就在应用里时不发系统通知；自己取消的、正看着的那一篇都不提示", async () => {
        vi.spyOn(document, "hasFocus").mockReturnValue(true);
        const paper = snap("t1", { status: "done", title: "注意力机制" });
        await announceDone(paper);
        expect(last("notify")).toBeUndefined();
        expect(toast.toasts()).toHaveLength(1);
        toast.clear();
        await announceDone(snap("t2", { status: "cancelled" }));
        expect(toast.toasts()).toEqual([]);
        window.location.hash = "#/reader/t1";
        await announceDone(paper);
        expect(toast.toasts()).toEqual([]);
        window.location.hash = "";
        const away = showing("t1");
        await announceDone(paper);
        expect(toast.toasts()).toEqual([]);
        away();
        await announceDone(paper);
        expect(toast.toasts()).toHaveLength(1);
    });

    it("程序坞角标等于正在翻译的篇数", () => {
        expect(last("badge")).toEqual({
            type: "badge",
            count: taskStore.activeCount(),
        });
    });
});

describe("在浏览器里", () => {
    it("不登记任何监听，也不报错", () => {
        const listen = vi.spyOn(window, "addEventListener");
        createRoot((off) => {
            bindMac(document.documentElement);
            off();
        });
        expect(listen).not.toHaveBeenCalled();
    });
});
