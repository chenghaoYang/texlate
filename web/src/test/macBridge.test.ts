// @vitest-environment jsdom
// 与 Mac 应用的往来：菜单栏内容、点菜单、交来的文件、角标。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, createSignal } from "solid-js";
import { takeFiles, waitingFiles } from "../shell/inbox";
import { bindMac } from "../shell/mac";
import { findCommand, menuSummary } from "../shell/menubar";
import { resetRouterForTest, route } from "../router";
import { taskStore } from "../stores/tasks";
import {
    closePalette,
    palette,
    provideCommands,
    type Command,
} from "../ui/commands";

const nothing = () => {};
const command = (id: string, more: Partial<Command> = {}): Command => ({
    id,
    label: id,
    run: nothing,
    ...more,
});

describe("菜单栏内容", () => {
    it("有对象的命令归「论文」并写明是哪一篇，其余默认归「显示」", () => {
        const menus = menuSummary([
            { subject: "注意力机制", commands: [command("star")] },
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

    it("短名单展开成子菜单，其余下一层加省略号，且不为此取数据", () => {
        const load = vi.fn(async () => []);
        const [menu] = menuSummary([
            {
                commands: [
                    command("look", {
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
});

describe("在 Mac 应用里", () => {
    const sent = vi.fn();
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
                        return Promise.resolve(null);
                    },
                },
            },
        });
        dispose = createRoot((off) => {
            provideCommands(() => ({
                commands: [
                    command("star", { checked: starred(), run: star }),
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
