// 线：论文之间的弧怎样拱，空白的航线怎样绕开别的岛。
import { describe, expect, it } from "vitest";
import { onArc } from "../explore/atlas/curve";
import { surveyOf } from "./_atlas";

const far = ([ax, ay]: readonly number[], [bx, by]: readonly number[]) =>
    Math.hypot(ax - bx, ay - by);

describe("论文之间的弧", () => {
    /** 从原点连过去，弧线中点在哪里；y 朝下 */
    const middle = (x: number, y: number) => onArc([0, 0], [x, y]);

    it("左右隔开的两篇之间，一律向上拱", () => {
        for (const x of [-1, 1])
            for (const y of [-0.5, 0, 0.5])
                expect(middle(x, y)[1]).toBeLessThan(y / 2 - 0.05);
    });

    it("正下方稍偏左和稍偏右的两篇，弧线挨在一起，不会各往一边鼓", () => {
        expect(far(middle(0.01, 1), middle(-0.01, 1))).toBeLessThan(0.02);
    });
});

describe.each([57, 80, 300, 1500])("%i 篇时空白的航线", (count) => {
    const { chart, home, coast, bridges } = surveyOf(count);

    it("每处空白各有一条，两端搭在各自的岸上", () => {
        expect(bridges).toHaveLength(chart.gaps.length);
        expect(new Set(bridges.map(({ gap }) => gap.id)).size).toBe(
            chart.gaps.length,
        );
        for (const { gap, path } of bridges) {
            const ends = [path[0], path.at(-1)!].map(([x, y]) =>
                coast.at(x, y),
            );
            expect(ends).toEqual(gap.isles.map(({ index }) => index));
        }
    });

    it("途中不踏上别的岛", () => {
        for (const { gap, path } of bridges) {
            const own = [-1, ...gap.isles.map(({ index }) => index)];
            for (const [x, y] of path) expect(own).toContain(coast.at(x, y));
        }
    });

    it("问号整个留在全图里，航线不绕到画面外", () => {
        const [left, top, right, bottom] = home.box;
        const within = ([x, y]: readonly number[], margin: number) =>
            x - margin >= left &&
            y - margin >= top &&
            x + margin <= right &&
            y + margin <= bottom;
        for (const { middle, path } of bridges) {
            expect(within(middle, 0.04)).toBe(true);
            for (const at of path) expect(within(at, 0)).toBe(true);
        }
    });

    it("问号不压论文，也不挨着别的问号", () => {
        for (const { middle } of bridges) {
            for (const { index } of chart.papers)
                expect(
                    far(middle, [home.x[index], home.y[index]]),
                ).toBeGreaterThan(0.05);
            for (const other of bridges)
                if (other.middle !== middle)
                    expect(far(middle, other.middle)).toBeGreaterThan(0.1);
        }
    });
});
