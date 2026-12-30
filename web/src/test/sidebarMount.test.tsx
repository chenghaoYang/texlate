// @vitest-environment jsdom
// 论文分组由 App 单独画进侧栏，不随页面重建：换页、收起侧栏都不能多画一份，
// 应用卸下后也不留监听和内容。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import { api } from "../api/client";
import App from "../App";
import { navigate, resetRouterForTest, type Route } from "../router";
import { resetSidebar } from "../shell/sideState";
import { commandSets } from "../ui/commands";
import { filed, group, libraryServer } from "./_librarykit";
import { flush, snap } from "./_taskkit";

const all = (css: string) => [
    ...document.body.querySelectorAll<HTMLElement>(css),
];
const settle = async () => {
    for (let i = 0; i < 8; i++) await flush();
};

type Listener = EventListenerOrEventListenerObject;

/** 数出还挂在窗口上的监听，一个不剩的类型不列 */
function watchWindow(): () => Record<string, number> {
    const held = new Map<string, Set<unknown>>();
    const of = (type: string) => {
        if (!held.has(type)) held.set(type, new Set());
        return held.get(type)!;
    };
    const { addEventListener: add, removeEventListener: remove } = window;
    vi.spyOn(window, "addEventListener").mockImplementation(
        (type: string, fn: Listener, how?: boolean | object) => {
            of(type).add(fn);
            add.call(window, type, fn, how);
        },
    );
    vi.spyOn(window, "removeEventListener").mockImplementation(
        (type: string, fn: Listener, how?: boolean | object) => {
            of(type).delete(fn);
            remove.call(window, type, fn, how);
        },
    );
    return () =>
        Object.fromEntries(
            [...held]
                .filter(([, fns]) => fns.size)
                .map(([type, fns]) => [type, fns.size] as const),
        );
}
/** 装上又摘干净的不算 */
const still = (counts: Record<string, number>) =>
    Object.fromEntries(Object.entries(counts).filter(([, n]) => n));

let dispose: (() => void) | undefined;

beforeEach(() => {
    localStorage.clear();
    libraryServer({
        groups: [group("g1", "视频理解"), group("g2", "强化学习", 45)],
        papers: { a: filed("g1"), b: filed("g2") },
    });
    vi.spyOn(api, "tasks").mockImplementation((_status, trashed) =>
        Promise.resolve(
            trashed
                ? []
                : ["a", "b"].map((id) => snap(id, { published_rev: 1 })),
        ),
    );
    vi.stubGlobal(
        "fetch",
        vi.fn(() => Promise.resolve(new Response("{}", { status: 404 }))),
    );
    window.location.hash = "#/tasks";
    resetRouterForTest();
    resetSidebar();
});
afterEach(() => {
    dispose?.();
    dispose = undefined;
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

const mounted = () => ({
    heads: all("#library-sidebar .side-head").length,
    groups: all("#library-sidebar .side-group.hued").length,
    commands: commandSets()
        .flatMap((set) => set.commands)
        .filter((command) => command.id === "library.newGroup").length,
});

describe("侧栏里的论文分组", () => {
    it("换页、收起再展开侧栏，都只有一份，监听也不增加", async () => {
        const listening = watchWindow();
        dispose = render(() => App(), document.body);
        await settle();
        const once = { heads: 1, groups: 2, commands: 1 };
        expect(mounted()).toEqual(once);
        const [node] = all("#library-sidebar .side-head");
        const before = listening();
        expect(before.dragend).toBeGreaterThan(0);

        const tour: Route[] = [
            { page: "home" },
            { page: "settings" },
            { page: "tasks", group: "g1" },
            { page: "tasks" },
        ];
        for (const stop of tour) {
            navigate(stop);
            await settle();
            for (const side of ["folded", "docked"]) {
                all(".shell-toggle")[0].click();
                await settle();
                expect(all(".shell")[0].dataset.side).toBe(side);
                expect(mounted()).toEqual(once);
            }
        }
        // 还是最初那一份，不是拆了重画的
        expect(all("#library-sidebar .side-head")[0]).toBe(node);
        expect(still(listening())).toEqual(still(before));
    });

    it("应用卸下后内容、命令和监听都不留，再打开仍是一份", async () => {
        const listening = watchWindow();
        for (let i = 0; i < 2; i++) {
            const close = render(() => App(), document.body);
            await settle();
            expect(mounted()).toEqual({ heads: 1, groups: 2, commands: 1 });
            close();
            expect(mounted()).toEqual({ heads: 0, groups: 0, commands: 0 });
            expect(listening()).not.toHaveProperty("dragend");
            expect(listening()).not.toHaveProperty("drop");
        }
    });
});
