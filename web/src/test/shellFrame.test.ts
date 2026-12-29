// @vitest-environment jsdom
// 侧栏的开合、宽度、浮出与键盘走法。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createComponent, render } from "solid-js/web";
import Frame from "../shell/Frame";
import {
    docked,
    floating,
    resetSidebar,
    setFolded,
    SIDE,
    toggleSide,
    width,
} from "../shell/sideState";
import { navigate, resetRouterForTest, setImmersive } from "../router";
import { closePalette, palette } from "../ui/commands";
import { taskStore } from "../stores/tasks";
import { snap } from "./fakes";

let dispose: (() => void) | undefined;

const open = () => {
    dispose = render(
        () =>
            createComponent(Frame, {
                children: document.createElement("main"),
            }),
        document.body,
    );
};
const $ = <T extends HTMLElement>(css: string) =>
    document.body.querySelector<T>(css)!;
const state = () => $(".shell").dataset.side;
/** 真实点击的 detail 是 1，键盘触发的是 0 */
const click = (css: string, detail = 1) =>
    $(css).dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, detail }),
    );
const pointer = (target: EventTarget, type: string, init: MouseEventInit) =>
    target.dispatchEvent(
        new MouseEvent(type, { bubbles: true, cancelable: true, ...init }),
    );

beforeEach(() => {
    localStorage.clear();
    window.location.hash = "#/tasks";
    resetRouterForTest();
    resetSidebar();
});
afterEach(() => {
    dispose?.();
    dispose = undefined;
    closePalette();
    vi.useRealTimers();
    document.body.innerHTML = "";
});

describe("侧栏的开合", () => {
    it("收起后记住选择，页面照常显示，论文分组的位置仍在", () => {
        open();
        expect(state()).toBe("docked");
        expect($("#library-sidebar")).not.toBeNull();

        click(".shell-toggle");
        expect(state()).toBe("folded");
        expect(localStorage.getItem("texlate-sidebar-folded")).toBe("1");
        expect($("#library-sidebar")).not.toBeNull();
        expect($(".shell-toggle").getAttribute("aria-label")).toMatch(
            /显示|Show/,
        );

        click(".shell-toggle");
        expect(state()).toBe("docked");
    });

    it("阅读论文时默认收起，在这里展开不影响其他页面的选择", () => {
        open();
        setImmersive(true);
        expect(state()).toBe("folded");
        toggleSide();
        expect(state()).toBe("docked");

        setImmersive(false);
        toggleSide();
        expect(state()).toBe("folded");
        setImmersive(true);
        expect(state()).toBe("docked");
    });

    it("指针在左边缘停住才滑出，离开后收回；路过不触发", () => {
        vi.useFakeTimers();
        setFolded(true);
        open();
        pointer($(".shell-edge"), "pointerenter", {});
        vi.advanceTimersByTime(60);
        pointer($(".shell-edge"), "pointerleave", {});
        vi.advanceTimersByTime(500);
        expect(state()).toBe("folded");

        pointer($(".shell-edge"), "pointerenter", {});
        vi.advanceTimersByTime(130);
        expect(state()).toBe("floating");

        // 从左侧冲出窗口不算离开
        pointer(window, "pointermove", { clientX: -4 });
        vi.advanceTimersByTime(500);
        expect(floating()).toBe("hover");

        pointer(window, "pointermove", { clientX: 600 });
        vi.advanceTimersByTime(300);
        expect(state()).toBe("folded");
    });

    it("浮出后选好去处就收回；Esc 也能收回", () => {
        vi.useFakeTimers();
        setFolded(true);
        open();
        const slideOut = () => {
            pointer($(".shell-edge"), "pointerenter", {});
            vi.advanceTimersByTime(130);
        };
        slideOut();
        expect(state()).toBe("floating");
        navigate({ page: "atlas" });
        expect(state()).toBe("folded");

        slideOut();
        window.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", cancelable: true }),
        );
        expect(state()).toBe("folded");
    });
});

describe("侧栏宽度", () => {
    const drag = (from: number, to: number, release = true) => {
        pointer($(".shell-divider"), "pointerdown", { clientX: from });
        pointer($(".shell-divider"), "pointermove", { clientX: to });
        if (release) pointer($(".shell-divider"), "pointerup", { clientX: to });
    };

    it("拖动有上下限并记住结果，双击复位", () => {
        open();
        drag(240, 290);
        expect(width()).toBe(290);
        expect(localStorage.getItem("texlate-sidebar-width")).toBe("290");
        drag(290, 900);
        expect(width()).toBe(SIDE.max);
        drag(320, 180);
        expect(width()).toBe(SIDE.min);

        pointer($(".shell-divider"), "dblclick", {});
        expect(width()).toBe(SIDE.initial);
    });

    it("拖得很窄就收起，没松手时拖回来又能展开", () => {
        open();
        drag(240, 90, false);
        expect(docked()).toBe(false);
        pointer($(".shell-divider"), "pointermove", { clientX: 230 });
        expect(docked()).toBe(true);
        pointer($(".shell-divider"), "pointermove", { clientX: 40 });
        pointer($(".shell-divider"), "pointerup", {});
        expect(state()).toBe("folded");
        expect(document.querySelector(".shell-divider")).toBeNull();
    });

    it("分隔条可以用方向键调整", () => {
        open();
        $(".shell-divider").dispatchEvent(
            new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
        );
        expect(width()).toBe(SIDE.initial + 16);
        expect($(".shell-divider").getAttribute("aria-valuenow")).toBe(
            String(SIDE.initial + 16),
        );
    });
});

describe("侧栏内容", () => {
    it("当前页的那一行标为选中，整张表只占一个 Tab 位", () => {
        open();
        const rows = [
            ...document.querySelectorAll<HTMLElement>(
                ".shell-scroll .shell-row",
            ),
        ];
        expect(rows).toHaveLength(6);
        expect(
            rows.filter((row) => row.getAttribute("aria-current") === "page"),
        ).toEqual([$('a[href="#/tasks"].shell-row')]);
        expect(rows.filter((row) => row.tabIndex === 0)).toEqual([
            $('a[href="#/tasks"].shell-row'),
        ]);
    });

    it("看某个分组时论文库不再标为选中，侧栏里始终只有一处选中", () => {
        open();
        navigate({ page: "tasks", group: "g1" });
        expect(document.querySelector("[aria-current]")).toBeNull();
        // 选中的是分组那一行，由论文库的代码标出；Tab 仍从论文库进来
        expect($('a[href="#/tasks"].shell-row').tabIndex).toBe(0);
        navigate({ page: "tasks" });
        expect($("[aria-current]")).toBe($('a[href="#/tasks"].shell-row'));
    });

    it("上下键从去处一路走进论文分组", () => {
        open();
        const group = document.createElement("button");
        $("#library-sidebar").append(group);
        $('a[href="#/tasks"].shell-row').focus();
        const press = (key: string) =>
            document.activeElement!.dispatchEvent(
                new KeyboardEvent("keydown", {
                    key,
                    bubbles: true,
                    cancelable: true,
                }),
            );
        press("ArrowDown");
        expect(document.activeElement).toBe($('.shell-scroll a[href="#/"]'));
        press("ArrowDown");
        expect(document.activeElement).toBe(group);
        press("ArrowUp");
        press("ArrowUp");
        press("ArrowUp");
        expect(document.activeElement).toBe($('a[href="#/charts"].shell-row'));
    });

    it("搜索入口打开命令面板", () => {
        open();
        expect(palette()).toBeUndefined();
        click(".shell-search");
        expect(palette()).toEqual({ at: undefined });
    });

    it("没有任务时不显示进度；一个任务显示标题与百分比，多个任务合并成一行", async () => {
        open();
        expect(document.querySelector(".shell-active")).toBeNull();

        const rows = [
            snap("a", {
                status: "translating",
                title: "Elastic Threshold Attention",
                progress: 42,
            }),
        ];
        const { api } = await import("../api/client");
        const list = vi.spyOn(api, "tasks").mockResolvedValue(rows);
        await taskStore.refresh();
        expect($(".shell-active").textContent).toBe(
            "Elastic Threshold Attention42%",
        );
        expect($(".shell-active").getAttribute("href")).toBe("#/reader/a");

        list.mockResolvedValue([
            ...rows,
            snap("b", { status: "queued", title: "Beta", progress: 0 }),
        ]);
        await taskStore.refresh();
        expect($(".shell-active").textContent).toMatch(/2.*21%/);
        expect($(".shell-active").getAttribute("href")).toBe("#/tasks");

        list.mockResolvedValue([]);
        await taskStore.refresh();
        list.mockRestore();
    });
});
