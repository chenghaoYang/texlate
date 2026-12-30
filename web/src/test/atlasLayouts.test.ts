// 三种排列与海岸：点落在哪里，行怎么分，陆地是不是各归各的。
import { describe, expect, it } from "vitest";
import type { Chart, Paper } from "../explore/atlas/chart";
import { coastOf, extentOf } from "../explore/atlas/coast";
import { meaning, type Layout } from "../explore/atlas/lenses";
import { citation, tiersOf, time, type Sheet } from "../explore/atlas/timeline";
import { chartOf, surveyOf } from "./_atlas";

/** 1440 × 900 的窗口里，没有被浮层挡住的地方有多大，像素 */
const SHEET = { w: 1016, h: 668 };

const spot = ({ x, y }: Layout, { index }: Paper) => [x[index], y[index]];
/** 最近的两篇隔多远 */
const closest = (chart: Chart, layout: Layout): number => {
    let least = Infinity;
    for (const a of chart.papers)
        for (const b of chart.papers) {
            if (a.index >= b.index) continue;
            const [ax, ay] = spot(layout, a);
            const [bx, by] = spot(layout, b);
            least = Math.min(least, Math.hypot(ax - bx, ay - by));
        }
    return least;
};
const inBox = (chart: Chart, layout: Layout) => {
    const [left, top, right, bottom] = layout.box;
    return chart.papers.every((paper) => {
        const [x, y] = spot(layout, paper);
        return x >= left && x <= right && y >= top && y <= bottom;
    });
};

describe.each([1, 5, 18, 57, 300, 1500])("%i 篇", (count) => {
    const { chart, home } = surveyOf(count);
    const layouts = [home, time(chart, home, SHEET), citation(chart, SHEET)];

    it("三种排列都放得进各自的画幅", () => {
        for (const layout of layouts)
            expect(inBox(chart, layout), layout.lens).toBe(true);
    });

    it("按相似和按时间排列时，每篇都在自己的岛上", () => {
        for (const layout of layouts.slice(0, 2)) {
            const coast = coastOf(chart, layout);
            const adrift = chart.papers.filter(
                (paper) =>
                    coast.at(...(spot(layout, paper) as [number, number])) !==
                    paper.isle,
            );
            // 上千篇时，边上个别几篇会被更大的邻岛盖住
            expect(adrift.length, layout.lens).toBeLessThanOrEqual(
                count > 1000 ? count * 0.05 : 0,
            );
        }
    });

    it("按相似排列时点不叠在一起", () => {
        expect(closest(chart, home)).toBeGreaterThan(0.015);
    });
});

it.each([18, 80, 300, 1500])("%i 篇时，岛挤得再紧，中间也隔着水", (count) => {
    const { chart, home } = surveyOf(count);
    for (const layout of [home, time(chart, home, SHEET)]) {
        const coast = coastOf(chart, layout);
        let joined = 0;
        for (let x = -1.3; x < 1.3; x += 0.05)
            for (let y = -1, last = -1; y < 1; y += 0.002) {
                const isle = coast.at(x, y);
                if (isle >= 0 && last >= 0 && isle !== last) joined++;
                last = isle;
            }
        expect(joined, layout.lens).toBe(0);
    }
});

it("完全重合的几篇也分得开，而且每次打开都一样", () => {
    const chart = chartOf({
        papers: Object.fromEntries(
            Array.from({ length: 6 }, (_, i) => [`${i}`, { x: 0, y: 0 }]),
        ),
    });
    const [one, two] = [meaning(chart), meaning(chart)];
    expect(closest(chart, one)).toBeGreaterThan(0.05);
    expect(one.x).toEqual(two.x);
    expect(one.y).toEqual(two.y);
});

it("只有两三篇时不会拉到天边", () => {
    const chart = chartOf({ papers: { 甲: { x: 0 }, 乙: { x: 90 } } });
    const layout = meaning(chart);
    expect(closest(chart, layout)).toBeLessThan(0.5);
});

it("岛露出水面的范围包住岛上的论文", () => {
    const { chart, home } = surveyOf(57);
    const coast = coastOf(chart, home);
    for (const isle of chart.isles) {
        const [left, top, right, bottom] = extentOf(coast, isle.index)!;
        const inside = isle.papers.filter((paper) => {
            const [x, y] = spot(home, paper);
            return x > left && x < right && y > top && y < bottom;
        });
        expect(inside.length / isle.papers.length).toBeGreaterThan(0.95);
    }
});

describe("分行的两种排列照能用的地方排", () => {
    const { chart, home } = surveyOf(1500);
    /** 每行的上沿与下沿，离画幅上沿多少像素 */
    const linesOf = ({ box, rows }: Layout, { w }: Sheet) => {
        const px = (box[2] - box[0]) / w;
        return rows!.map(({ y, height }) =>
            [y - height / 2, y + height / 2].map((at) => (at - box[1]) / px),
        );
    };

    it.each([
        { w: 1016, h: 668 },
        { w: 556, h: 668 },
        { w: 1016, h: 336 },
        { w: 225, h: 668 },
        { w: 1376, h: 868 },
    ])("$w × $h：画幅就是那块地方，每篇都在里面，几行上下不重叠", (sheet) => {
        for (const layout of [
            time(chart, home, sheet),
            citation(chart, sheet),
        ]) {
            const [left, top, right, bottom] = layout.box;
            expect((right - left) / (bottom - top)).toBeCloseTo(
                sheet.w / sheet.h,
            );
            expect(inBox(chart, layout), layout.lens).toBe(true);
            const lines = linesOf(layout, sheet);
            const edges = [0, ...lines.flat(), sheet.h];
            for (let i = 1; i < edges.length; i++)
                expect(edges[i]).toBeGreaterThan(edges[i - 1] - 1e-3);
        }
    });

    it("大方向的名字各写一次，写在名下第一行上面留出的空里", () => {
        const sheet = { w: 1376, h: 868 };
        const layout = time(chart, home, sheet);
        const lines = linesOf(layout, sheet);
        const fields = chart.isles.flatMap(({ field }) => field || []);
        const heads = layout.heads!.map(({ name }) => name);
        expect(heads.toSorted()).toEqual([...new Set(fields)].sort());
        for (const { name, y } of layout.heads!) {
            const first = layout.rows!.findIndex(
                ({ isle }) => isle!.field === name,
            );
            const { y: middle, height } = layout.rows![first];
            expect(y).toBeCloseTo(middle - height / 2);
            const above = first ? lines[first - 1][1] : 0;
            expect(lines[first][0] - above).toBeGreaterThan(15.9);
        }
    });

    it("太矮时不写大方向，先让每行写得下自己的名字", () => {
        const layout = time(chart, home, SHEET);
        expect(layout.heads).toEqual([]);
        expect(layout.rules).toEqual([]);
        for (const [top, bottom] of linesOf(layout, SHEET))
            expect(bottom - top).toBeGreaterThan(15.9);
    });
});

describe("按时间排列", () => {
    it("越晚越靠右，每个方向一行，同一大方向的几行挨着", () => {
        const { chart, home } = surveyOf(300);
        const { x, y, rows } = time(chart, home, SHEET);
        const dated = chart.papers
            .filter(({ month }) => month !== undefined)
            .sort((a, b) => a.month! - b.month!);
        for (let i = 1; i < dated.length; i++)
            if (dated[i].month! > dated[i - 1].month!)
                expect(x[dated[i].index]).toBeGreaterThan(
                    x[dated[i - 1].index] - 1e-6,
                );
        expect(rows).toHaveLength(chart.isles.length);
        for (const { papers, y: middle, height } of rows!)
            for (const { index } of papers)
                expect(Math.abs(y[index] - middle)).toBeLessThan(height / 2);
        const fields = rows!.map(({ isle }) => isle!.field || isle!.id);
        const runs = fields.filter((field, i) => field !== fields[i - 1]);
        expect(runs).toHaveLength(new Set(fields).size);
    });

    it("没有日期的单独占左边一列，不混进时间轴", () => {
        const chart = chartOf({
            papers: {
                早: { year: 2020 },
                晚: { year: 2026 },
                甲: { year: null },
                乙: { year: null },
            },
        });
        const { x, undated } = time(chart, meaning(chart), SHEET);
        const at = (title: string) => x[chart.paper(title)!.index];
        const [left, right] = undated!;
        for (const title of ["甲", "乙"]) {
            expect(at(title)).toBeGreaterThan(left);
            expect(at(title)).toBeLessThan(right);
        }
        expect(at("早")).toBeGreaterThan(right);
        expect(at("晚")).toBeGreaterThan(at("早"));
    });

    it("都有日期时没有那一列；都没有日期时没有时间轴", () => {
        const dated = chartOf({ papers: { 甲: {}, 乙: {} } });
        expect(time(dated, meaning(dated), SHEET).undated).toBeUndefined();
        const none = chartOf({ papers: { 甲: { year: null } } });
        const layout = time(none, meaning(none), SHEET);
        expect(layout.time).toBeUndefined();
        expect(layout.undated).toBeUndefined();
    });
});

describe("按引用排列", () => {
    const papersCited = (counts: number[]) =>
        chartOf({
            papers: Object.fromEntries(
                counts.map((size, i) => [`${i}`, { size }]),
            ),
        }).papers;

    it("被引篇数相同的一行，越多越靠上，没有的篇数不留空行", () => {
        const tiers = tiersOf(papersCited([0, 9, 3, 0, 3]));
        expect(tiers.map(({ cited }) => cited)).toEqual([
            [9, 9],
            [3, 3],
            [0, 0],
        ]);
        expect(tiers.map(({ papers }) => papers.length)).toEqual([1, 2, 2]);
    });

    it("最多七行，人少的相邻几行并在一起，没被引用的始终单独一行", () => {
        const tiers = tiersOf(
            papersCited(Array.from({ length: 40 }, (_, i) => i)),
        );
        expect(tiers).toHaveLength(7);
        expect(tiers.at(-1)!.cited).toEqual([0, 0]);
        // 每一行接着上一行，没有漏掉的篇数
        for (let i = 1; i < tiers.length; i++)
            expect(tiers[i].cited[1]).toBe(tiers[i - 1].cited[0] - 1);
        expect(tiers.reduce((n, { papers }) => n + papers.length, 0)).toBe(40);
    });

    it("行高跟着论文数走，再少的也写得下行首的名字", () => {
        const { chart } = surveyOf(300);
        const { rows, box } = citation(chart, SHEET);
        const sorted = [...rows!].sort(
            (a, b) => a.papers.length - b.papers.length,
        );
        for (let i = 1; i < sorted.length; i++)
            expect(sorted[i].height).toBeGreaterThanOrEqual(
                sorted[i - 1].height - 1e-9,
            );
        const [left, , right] = box;
        expect(sorted[0].height / ((right - left) / SHEET.w)).toBeGreaterThan(
            39.9,
        );
    });
});
