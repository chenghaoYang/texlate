// @vitest-environment jsdom
import { For } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { closePeek, peek, stepPeek } from "../explore/papers";
import PaperLockup from "../paper/PaperLockup";
import { lookAround, nearest, roam } from "../paper/roam";
import { card } from "./_papers";
import { mountToBody } from "./helpers";

afterEach(() => {
    closePeek();
    vi.restoreAllMocks();
});

const box = (left: number, top: number, width = 100, height = 100) => ({
    left,
    top,
    right: left + width,
    bottom: top + height,
});

describe("方向键往哪走", () => {
    const grid = [box(0, 0, 220), box(236, 0), box(0, 116), box(116, 116, 220)];
    const go = (from: number, key: Parameters<typeof nearest>[2]) =>
        nearest(grid[from], grid, key);

    it("左右只在同一行里走", () => {
        expect(go(0, "ArrowRight")).toBe(1);
        expect(go(1, "ArrowRight")).toBe(-1);
        expect(go(2, "ArrowRight")).toBe(3);
    });

    it("上下落到正对着的那一张", () => {
        expect(go(0, "ArrowDown")).toBe(2);
        expect(go(1, "ArrowDown")).toBe(3);
        expect(go(2, "ArrowUp")).toBe(0);
        expect(go(0, "ArrowUp")).toBe(-1);
    });
});

describe("看看四周有谁", () => {
    it("每个方向看两步，到头就停，自己不算", () => {
        const line = (from: number, key: string) => {
            const to = from + (key === "ArrowRight" ? 1 : -1);
            return key.endsWith("t") && to >= 0 && to < 5 ? to : undefined;
        };
        expect(lookAround(1, line)).toEqual([2, 3, 0]);
    });
});

describe("一列论文", () => {
    /** jsdom 不排版，按次序给每条一个位置 */
    const list = () => {
        const root = mountToBody(() => (
            <main onKeyDown={roam}>
                <For each={["甲", "乙", "丙"]}>
                    {(key) => <PaperLockup paper={card(key)} />}
                </For>
            </main>
        ));
        root.querySelectorAll("article").forEach((row, i) => {
            row.getBoundingClientRect = () =>
                ({ ...box(0, i * 60, 300, 50) }) as DOMRect;
            row.scrollIntoView = () => {};
        });
        return [...root.querySelectorAll<HTMLElement>("[data-roam]")];
    };
    const press = (el: HTMLElement, key: string) =>
        el.dispatchEvent(
            new KeyboardEvent("keydown", {
                key,
                bubbles: true,
                cancelable: true,
            }),
        );

    it("上下键移动焦点，到头就停", () => {
        const [first, second, third] = list();
        first.focus();
        press(first, "ArrowDown");
        expect(document.activeElement).toBe(second);
        press(second, "ArrowDown");
        press(third, "ArrowDown");
        expect(document.activeElement).toBe(third);
    });

    it("空格打开速览，方向键接着换到旁边那篇", () => {
        const [first] = list();
        press(first, " ");
        expect(peek()?.paper.key).toBe("甲");
        expect(stepPeek("ArrowDown")).toBe(true);
        expect(peek()?.paper.key).toBe("乙");
        expect(peek()?.origin?.textContent).toContain("乙");
        expect(stepPeek("ArrowUp")).toBe(true);
        expect(stepPeek("ArrowUp")).toBe(false);
        expect(peek()?.paper.key).toBe("甲");
    });

    it("速览开着时说得出旁边是哪几篇，问的时候自己不动", () => {
        const [first] = list();
        press(first, " ");
        const near = () =>
            peek()
                ?.step?.near?.()
                .map(({ key }) => key);
        expect(near()).toEqual(["乙", "丙"]);
        expect(near()).toEqual(["乙", "丙"]);
        stepPeek("ArrowDown");
        expect(near()).toEqual(["丙", "甲"]);
    });
});
