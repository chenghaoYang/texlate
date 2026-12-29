// @vitest-environment jsdom
// 快捷键帮助：内容来自命令表，能按中文、拼音、按键查，关掉单字母键后如实变灰。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

import { navigate } from "../router";
import KeyHelp from "../shell/KeyHelp";
import { closeKeyHelp, keyHelpShown } from "../shell/helpState";
import { provideGlobalCommands } from "../shell/globals";
import {
    bindCommandKeys,
    provideCommands,
    type Command,
    type CommandSet,
} from "../ui/commands";
import { singleKeys } from "../ui/keys";
import { mountToBody } from "./helpers";

const run = vi.fn();
const PAGE: CommandSet = {
    hints: [
        { keys: ["↑", "↓"], label: "在论文之间移动" },
        { keys: ["S"], label: "放进稍后读" },
    ],
    commands: [
        { id: "find", label: "查找…", keys: "⌘F", run },
        { id: "save", label: "稍后读", keys: "S", aliases: ["save"], run },
        { id: "none", label: "没有快捷键的", run },
    ],
};

/** 挂上全局命令、一个有自己命令的页面和帮助窗口 */
const open = (extra: Command[] = []) => {
    mountToBody(() => {
        bindCommandKeys();
        provideGlobalCommands();
        provideCommands(() => PAGE);
        provideCommands(() => ({ commands: extra }));
        return (
            <>
                <button type="button">页面上的按钮</button>
                <KeyHelp />
            </>
        );
    });
};
beforeEach(() => {
    navigate({ page: "tasks" });
    HTMLElement.prototype.scrollBy = vi.fn() as never;
});
afterEach(() => {
    closeKeyHelp();
    singleKeys.set("on");
});

const one = <T extends Element>(css: string) => document.querySelector<T>(css);
const all = (css: string) => [...document.querySelectorAll<HTMLElement>(css)];
const press = (key: string, init: KeyboardEventInit = {}) =>
    (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent("keydown", {
            key,
            bubbles: true,
            cancelable: true,
            ...init,
        }),
    );
const input = () => one<HTMLInputElement>(".key-help input")!;
const type = (text: string) => {
    input().value = text;
    input().dispatchEvent(new InputEvent("input", { bubbles: true }));
};
const heads = () => all(".key-help h3").map((el) => el.textContent);
const rows = () =>
    all(".key-help dt").map((el) => {
        const keys = [...el.parentElement!.querySelectorAll("kbd")];
        return [el, ...keys].map((part) => part.textContent).join(" ");
    });

describe("快捷键帮助", () => {
    it("按 ? 打开，当前页面排第一，再是前往与通用", () => {
        open();
        press("?", { shiftKey: true });
        expect(heads()).toEqual(["论文库", "前往", "通用"]);
        expect(rows().slice(0, 3)).toEqual([
            "查找 ⌘F",
            "稍后读 S",
            "在论文之间移动 ↑ ↓",
        ]);
        expect(rows()).toContain("今日 ⌘1");
        expect(rows()).toContain("撤销 ⌘Z");
    });

    it("命令和说明写的是同一个键时只留命令", () => {
        open();
        press("?");
        expect(rows().filter((row) => row.endsWith(" S"))).toEqual([
            "稍后读 S",
        ]);
    });

    it("被页面占了的键，不再列原来的用处", () => {
        open([{ id: "own", label: "这一页自己的", keys: "⌘1", run }]);
        press("?");
        expect(rows().filter((row) => row.includes("⌘1"))).toEqual([
            "这一页自己的 ⌘1",
        ]);
    });

    it.each([
        ["稍后", "稍后读 S"],
        ["shaohou", "稍后读 S"],
        ["save", "稍后读 S"],
        ["cmd f", "查找 ⌘F"],
        ["⌘f", "查找 ⌘F"],
        ["shift cmd z", "重做 ⇧⌘Z"],
    ])("打 %s 找到「%s」", (typed, row) => {
        open();
        press("?");
        type(typed);
        expect(rows()).toEqual([row]);
    });

    it("只打一个字母时，不把带 ⇧ 和空格的都算上", () => {
        open();
        press("?");
        type("s");
        expect(rows()).toContain("稍后读 S");
        expect(rows()).not.toContain("重做 ⇧⌘Z");
    });

    it("找不到时说一声", () => {
        open();
        press("?");
        type("没有这种键");
        expect(rows()).toEqual([]);
        expect(one(".key-help-list")!.textContent).toBe("没有对得上的快捷键");
    });

    it("Esc 先清掉打的字，再关上，焦点回到原处", () => {
        open();
        const button = one<HTMLButtonElement>("button")!;
        button.focus();
        press("?");
        expect(document.activeElement).toBe(input());
        type("稍后");
        expect(press("Escape")).toBe(false);
        expect(input().value).toBe("");
        one("dialog")!.dispatchEvent(new Event("cancel", { cancelable: true }));
        expect(keyHelpShown()).toBe(false);
        expect(document.activeElement).toBe(button);
    });

    it("再按一次 ? 关上；已经打了字时，? 只是一个字", () => {
        open();
        press("?");
        type("稍");
        expect(press("?")).toBe(true);
        expect(keyHelpShown()).toBe(true);
        type("");
        press("?");
        expect(keyHelpShown()).toBe(false);
    });

    it("去了别的页面就收起", () => {
        open();
        press("?");
        navigate({ page: "atlas" });
        expect(keyHelpShown()).toBe(false);
    });

    it("在这里就能关掉单字母快捷键，相应的几行变灰，带 ⌘ 的不变", () => {
        open();
        press("?");
        const off = () =>
            all(".key-help .off > dt").map((el) => el.textContent);
        expect(off()).toEqual([]);
        one<HTMLInputElement>(".key-help [role=switch]")!.click();
        expect(singleKeys.get()).toBe("off");
        expect(off()).toEqual(["稍后读", "键盘快捷键"]);
        closeKeyHelp();
        press("?");
        expect(keyHelpShown()).toBe(false);
    });
});
