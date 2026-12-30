// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { contextMenu, MenuHost, showMenu, type MenuEntry } from "../ui/menu";
import { mountToBody } from "./helpers";

const item = (label: string, more: object = {}) => ({
    label,
    run: vi.fn(),
    ...more,
});
const names = () =>
    [...document.querySelectorAll(".ui-menu > *")].map((el) =>
        el.tagName === "HR" ? "-" : el.textContent,
    );
const rightClick = (entries: MenuEntry[]) => {
    const e = new MouseEvent("contextmenu", { cancelable: true });
    contextMenu(() => entries)(e);
    return e;
};

afterEach(() => {
    document
        .querySelector(".ui-menu")
        ?.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
        );
    vi.unstubAllGlobals();
});

describe("右键菜单", () => {
    it("不写快捷键，不列出不能用的项，也不留下多余的分隔线", () => {
        mountToBody(() => <MenuHost />);
        rightClick([
            item("粘贴", { disabled: true }),
            "-",
            item("打开", { keys: "↩" }),
            "-",
            { group: "标记", items: [item("已读", { disabled: true })] },
            "-",
            item("移到分组", { keys: "G" }),
            "-",
            item("重试", { disabled: true }),
        ]);
        expect(names()).toEqual(["打开", "-", "移到分组"]);
    });

    it("清单里自己接右键事件再弹出的菜单也一样精简", () => {
        mountToBody(() => <MenuHost />);
        showMenu(new MouseEvent("contextmenu"), [
            item("打开", { keys: "↩" }),
            item("重试", { disabled: true }),
        ]);
        expect(names()).toEqual(["打开"]);
    });

    it("没有一项能用时留给系统默认菜单", () => {
        mountToBody(() => <MenuHost />);
        const e = rightClick([item("重试", { disabled: true }), "-"]);
        expect(e.defaultPrevented).toBe(false);
        expect(names()).toEqual([]);
    });

    it("按钮弹出的菜单照旧写快捷键，不能用的项变灰", () => {
        mountToBody(() => <MenuHost />);
        showMenu(document.body, [
            item("打开", { keys: "↩" }),
            item("重试", { disabled: true }),
        ]);
        expect(names()).toEqual(["打开↩", "重试"]);
    });

    it("按钮下面放不开时翻到按钮上面，不盖住按钮", () => {
        mountToBody(() => <MenuHost />);
        vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(
            300,
        );
        const button = document.createElement("button");
        button.getBoundingClientRect = () =>
            ({ left: 10, top: 700, bottom: 730 }) as DOMRect;
        showMenu(button, [item("打开"), item("删除")]);
        const { style } = document.querySelector<HTMLElement>(".ui-menu")!;
        expect(Number.parseInt(style.top) + 300).toBeLessThan(700);
        vi.restoreAllMocks();
    });

    it("从对话框里弹出的菜单也在对话框里，Esc 只收菜单", () => {
        mountToBody(() => <MenuHost />);
        const dialog = document.createElement("dialog");
        dialog.open = true;
        dialog.innerHTML = "<p><button>下载…</button></p>";
        document.body.append(dialog);
        showMenu(dialog.querySelector("button")!, [item("译文 PDF")]);
        const menu = dialog.querySelector(".ui-menu")!;
        expect(menu).not.toBeNull();
        const e = new KeyboardEvent("keydown", {
            key: "Escape",
            bubbles: true,
            cancelable: true,
        });
        menu.dispatchEvent(e);
        expect(e.defaultPrevented).toBe(true);
        expect(names()).toEqual([]);
        dialog.remove();
    });

    it("系统菜单返回的序号对应过滤之后的那一项", async () => {
        const open = item("打开");
        const postMessage = vi.fn().mockResolvedValue(0);
        vi.stubGlobal("webkit", { messageHandlers: { menu: { postMessage } } });
        rightClick([item("粘贴", { disabled: true }), "-", open]);
        await vi.waitFor(() => expect(open.run).toHaveBeenCalledOnce());
    });
});
