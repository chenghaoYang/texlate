// 正文什么时候两端对齐：一栏够宽，每一行又都快排满。
import { describe, expect, it } from "vitest";
import { isEven } from "../blocks/even";

const SIZE = 18;
/** 各行文字的右端离栏的右边差多少，从上到下 */
const lines = (column: number, ...short: number[]) =>
    short.map((gap, row) => ({
        top: row * 32,
        bottom: row * 32 + 22,
        right: column - gap,
        width: column - gap,
    }));
const box = (width: number) => ({ top: 0, bottom: 96, right: width, width });
const even = (width: number, ...short: number[]) =>
    isEven(box(width), SIZE, lines(width, ...short));

describe("正文的两端对齐", () => {
    it("每行都快排满时对齐；最后一行多短都不算", () => {
        expect(even(660, 0, 12, 30, 400)).toBe(true);
    });

    it("有一行空出一大截就靠左，免得整行被拉开", () => {
        expect(even(660, 0, 90, 12, 400)).toBe(false);
    });

    it("一栏放不下三十个汉字时靠左", () => {
        expect(even(30 * SIZE, 0, 4, 100)).toBe(true);
        expect(even(30 * SIZE - 1, 0, 4, 100)).toBe(false);
    });

    it("同一行里分成几截的文字合起来算，上标不另算一行", () => {
        const [first, second] = lines(660, 0, 300);
        const start = { ...first, right: 200, width: 200 };
        const raised = { top: 2, bottom: 12, right: 210, width: 10 };
        expect(isEven(box(660), SIZE, [start, raised, first, second])).toBe(
            true,
        );
    });
});
