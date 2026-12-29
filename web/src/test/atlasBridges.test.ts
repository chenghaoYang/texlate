import { describe, expect, it } from "vitest";
import { bridgesOf } from "../explore/atlas/bridges";
import { surveyOf } from "./_atlas";

const far = ([ax, ay]: readonly number[], [bx, by]: readonly number[]) =>
    Math.hypot(ax - bx, ay - by);

describe.each([57, 80, 300, 1500])("%i 篇时空白的航线", (count) => {
    const { chart, home, coast } = surveyOf(count);
    const bridges = bridgesOf(chart, home, coast);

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
