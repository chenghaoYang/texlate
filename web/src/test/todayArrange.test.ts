import { describe, expect, it } from "vitest";
import {
    arrange,
    columnsFor,
    nearest,
    refill,
    type Format,
} from "../explore/today/arrange";

const cards = (...formats: Format[]) =>
    formats.map((format, i) => ({ id: String(i), format }));
const plain = (count: number) =>
    cards(...Array.from({ length: count }, () => "question" as const));

describe("今日大卡的排布", () => {
    it("两列时每行一宽一窄，宽的一侧逐行互换", () => {
        const rows = arrange(plain(6), 2);
        expect(rows.map((row) => row.map(({ span }) => span))).toEqual([
            ["wide", "narrow"],
            ["narrow", "wide"],
            ["wide", "narrow"],
        ]);
    });

    it("单数时第一张独占整行", () => {
        const rows = arrange(plain(5), 2);
        expect(rows.map((row) => row.length)).toEqual([1, 2, 2]);
        expect(rows[0][0]).toMatchObject({ item: { id: "0" }, span: "full" });
    });

    it("三列时凑不满的行放两张，不留单独一张", () => {
        for (let count = 3; count < 12; count++) {
            const sizes = arrange(plain(count), 3).map((row) => row.length);
            expect(Math.min(...sizes)).toBeGreaterThan(1);
        }
    });

    it("任何张数和列数下每张都只出现一次，每行至多一张宽卡", () => {
        for (const columns of [1, 2, 3])
            for (let count = 0; count < 10; count++) {
                const rows = arrange(plain(count), columns);
                const ids = rows.flat().map(({ item }) => item.id);
                expect([...ids].sort()).toEqual(
                    plain(count).map(({ id }) => id),
                );
                for (const row of rows)
                    expect(
                        row.filter(({ span }) => span !== "narrow"),
                    ).toHaveLength(1);
            }
    });

    it("要横着铺开的版式换到同一行的宽位置", () => {
        const [first, second] = arrange(
            cards("cover", "gap", "versus", "number"),
            2,
        );
        expect(first.map(({ item }) => item.format)).toEqual(["cover", "gap"]);
        expect(second.map(({ item, span }) => [item.format, span])).toEqual([
            ["number", "narrow"],
            ["versus", "wide"],
        ]);
    });

    it("正文区窄于一宽一窄时改成单列", () => {
        expect([680, 896, 897, 1128, 1488].map(columnsFor)).toEqual([
            1, 1, 2, 2, 3,
        ]);
    });
});

describe("书架换一篇", () => {
    const keys = ["a", "b", "c", "d", "e"];
    const without = (...gone: string[]) =>
        refill(keys, (key) => gone.includes(key));

    it("空位由最后一篇补上，其余不动", () => {
        expect(without("b")).toEqual(["a", "e", "c", "d"]);
    });

    it("最后一篇也不要时再往前取", () => {
        expect(without("b", "e")).toEqual(["a", "d", "c"]);
        expect(without("a", "b", "c", "d", "e")).toEqual([]);
    });
});

describe("方向键在卡片间移动", () => {
    const box = (left: number, top: number, width = 100, height = 100) => ({
        left,
        top,
        right: left + width,
        bottom: top + height,
    });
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
