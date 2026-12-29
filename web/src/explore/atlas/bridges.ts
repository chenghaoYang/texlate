// 空白的虚线桥架在哪里：两岛隔水最近的几对论文之间各试几种弯度，取不横穿别的岛、
// 中央又落在水面上的那条。只随排列变，筛选时不挪动。

import type { Chart, Gap, Isle, Paper } from "./chart";
import type { Layout } from "./lenses";

export type Point = readonly [number, number];

export interface Bridge {
    gap: Gap;
    ends: readonly [Point, Point];
    /** 弯度，占两端距离的比例；正负是拱向哪一侧 */
    bend: number;
    /** 桥的正中，空白标记挂在这里 */
    middle: Point;
}

const BENDS = [0.16, -0.16, 0, 0.34, -0.34];
/** 试隔得最近的几对 */
const PAIRS = 8;
/** 每座岛最多看这么多篇 */
const SAMPLE = 80;

/** 弧上的一点，与画布里画的是同一条曲线 */
export function along(a: Point, b: Point, bend: number, t: number): Point {
    const cx = (a[0] + b[0]) / 2 + (b[1] - a[1]) * bend;
    const cy = (a[1] + b[1]) / 2 - (b[0] - a[0]) * bend;
    const s = 1 - t;
    return [
        s * s * a[0] + 2 * s * t * cx + t * t * b[0],
        s * s * a[1] + 2 * s * t * cy + t * t * b[1],
    ];
}

export function bridgesOf(chart: Chart, layout: Layout): Bridge[] {
    const { x, y, reach } = layout;
    const at = ({ index }: Paper): Point => [x[index], y[index]];
    const nearest = ([px, py]: Point): { isle: number; far: number } => {
        let far = Infinity;
        let isle = -1;
        for (const { index, isle: owner } of chart.papers) {
            const gap = Math.hypot(x[index] - px, y[index] - py);
            if (gap >= far) continue;
            far = gap;
            isle = owner;
        }
        return { isle, far };
    };
    /** 隔得最近的几对，起点各不相同 */
    const pairs = ([left, right]: readonly [Isle, Isle]): [Point, Point][] =>
        left.papers
            .slice(0, SAMPLE)
            .map((paper) => {
                const a = at(paper);
                let b = a;
                let far = Infinity;
                for (const other of right.papers.slice(0, SAMPLE)) {
                    const c = at(other);
                    const gap = Math.hypot(a[0] - c[0], a[1] - c[1]);
                    if (gap >= far) continue;
                    far = gap;
                    b = c;
                }
                return { ends: [a, b] as [Point, Point], far };
            })
            .sort((p, q) => p.far - q.far)
            .slice(0, PAIRS)
            .map(({ ends }) => ends);

    const middles: Point[] = [];
    return chart.gaps.map((gap): Bridge => {
        const [left, right] = gap.isles;
        let best: Bridge | undefined;
        let least = Infinity;
        for (const [a, b] of pairs(gap.isles)) {
            const length = Math.max(1e-6, Math.hypot(a[0] - b[0], a[1] - b[1]));
            // 桥头落在海岸里面一点
            const inset = Math.min(0.42, (reach * 0.42) / length);
            const ends = [
                along(a, b, 0, inset),
                along(a, b, 0, 1 - inset),
            ] as const;
            for (const bend of BENDS) {
                const middle = along(...ends, bend, 0.5);
                let cost = length / reach / 6 + Math.abs(bend) * 0.8;
                for (let t = 0.1; t < 0.95; t += 0.1) {
                    const { isle, far } = nearest(along(...ends, bend, t));
                    if (far > reach * 0.8) continue;
                    cost +=
                        isle === left.index || isle === right.index
                            ? 0.15
                            : 1.5;
                }
                if (nearest(middle).far < reach * 0.55) cost += 2.5;
                for (const other of middles)
                    if (
                        Math.hypot(middle[0] - other[0], middle[1] - other[1]) <
                        0.16
                    )
                        cost += 3;
                if (cost >= least) continue;
                least = cost;
                best = { gap, ends, bend, middle };
            }
        }
        middles.push(best!.middle);
        return best!;
    });
}
