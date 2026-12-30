// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { singleKeys } from "../ui/keys";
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

    it("用键盘打开的一开始就停在第一个能用的项上，用鼠标打开的不预先选", () => {
        mountToBody(() => (
            <>
                <button>更多</button>
                <MenuHost />
            </>
        ));
        const button = document.querySelector("button")!;
        const entries = [item("重试", { disabled: true }), item("打开")];
        // jsdom 分不清焦点是怎么来的，由测试说明
        const byKeys = vi.spyOn(button, "matches");
        for (const [keyboard, at] of [
            [true, "打开"],
            [false, "重试打开"],
        ] as const) {
            byKeys.mockReturnValue(keyboard);
            showMenu(button, entries);
            expect(document.activeElement?.textContent).toBe(at);
            document
                .querySelector(".ui-menu")!
                .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        }
    });

    it("关掉单字母快捷键以后，按钮菜单里也不再写它们", () => {
        mountToBody(() => (
            <>
                <button>更多</button>
                <MenuHost />
            </>
        ));
        const hints = () => {
            showMenu(document.querySelector("button")!, [
                item("稍后读", { keys: "S" }),
                item("简介", { keys: "⌘I" }),
            ]);
            return [...document.querySelectorAll(".ui-menu kbd")].map(
                (el) => el.textContent,
            );
        };
        expect(hints()).toEqual(["S", "⌘I"]);
        singleKeys.set("off");
        expect(hints()).toEqual(["⌘I"]);
        singleKeys.set("on");
    });

    it("Esc 只收菜单，不连同底下的对话框一起关；焦点回到原来的按钮", () => {
        mountToBody(() => (
            <>
                <button>更多</button>
                <MenuHost />
            </>
        ));
        const button = document.querySelector("button")!;
        button.focus();
        showMenu(button, [item("打开")]);
        const e = new KeyboardEvent("keydown", {
            key: "Escape",
            bubbles: true,
            cancelable: true,
        });
        document.querySelector(".ui-menu")!.dispatchEvent(e);
        // 没有拦下的 Esc，浏览器会拿去关对话框
        expect(e.defaultPrevented).toBe(true);
        expect(names()).toEqual([]);
        expect(document.activeElement).toBe(button);
    });

    it("系统菜单返回的序号对应过滤之后的那一项", async () => {
        const open = item("打开");
        const postMessage = vi.fn().mockResolvedValue(0);
        vi.stubGlobal("webkit", { messageHandlers: { menu: { postMessage } } });
        rightClick([item("粘贴", { disabled: true }), "-", open]);
        await vi.waitFor(() => expect(open.run).toHaveBeenCalledOnce());
    });

    it("系统画的字没有自动间隙：交给它的菜单里补上空格，网页自己画的不补", () => {
        const entries: MenuEntry[] = [
            item("打开PDF原文"),
            { group: "移到3个分组", items: [item("复制BibTeX")] },
        ];
        const postMessage = vi.fn().mockResolvedValue(null);
        vi.stubGlobal("webkit", { messageHandlers: { menu: { postMessage } } });
        rightClick(entries);
        expect(postMessage.mock.lastCall![0].items).toMatchObject([
            { label: "打开 PDF 原文" },
            { group: "移到 3 个分组", items: [{ label: "复制 BibTeX" }] },
        ]);
        vi.unstubAllGlobals();
        mountToBody(() => <MenuHost />);
        rightClick(entries);
        expect(names()[0]).toBe("打开PDF原文");
    });
});
