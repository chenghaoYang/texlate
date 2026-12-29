// 三个镜头的坐标。同一批论文，三种排法：
//   语义：越近越像；时间：横轴年月，每个星群一条航道；
//   引用：横轴年月，纵轴是被库内几篇引用。
// 都落在同一张世界画幅里，切换镜头只是把点移动过去。

import { createCells } from "./cells";
import type { Chart, Isle, Paper } from "./chart";
import { WORLD } from "./field";
import { clamp } from "./motion";

export type Lens = "meaning" | "time" | "citation";

/** 左、上、右、下 */
export type Box = readonly [number, number, number, number];

export interface TimeScale {
    first: number;
    last: number;
    /** 某个月初的横坐标 */
    x(month: number): number;
}

export interface Lane {
    isle: Isle;
    y: number;
    height: number;
}

export interface Layout {
    lens: Lens;
    x: Float32Array;
    y: Float32Array;
    /** 一篇论文撑起的陆地半径 */
    reach: number;
    /** 相邻两篇一般隔多远 */
    near: number;
    box: Box;
    time?: TimeScale;
    lanes?: Lane[];
    /** 引用镜头的横线：被几篇引用，落在哪个高度 */
    counts?: { count: number; y: number }[];
}

const median = (list: number[]): number =>
    list.sort((a, b) => a - b)[list.length >> 1] ?? 0;

/** 每篇到同群第 k 近那篇的距离，取中位数；同群不够 k 篇时按最远的算 */
function spacing({ isles }: Chart, { x, y }: Points2, k: number): number {
    const near: number[] = [];
    for (const { papers } of isles) {
        // 大群抽样即可，中位数用不着每一篇
        const stride = Math.ceil(papers.length / 60);
        for (let i = 0; i < papers.length; i += stride) {
            const a = papers[i].index;
            const gaps = papers
                .map(({ index: b }) => Math.hypot(x[a] - x[b], y[a] - y[b]))
                .sort((p, q) => p - q);
            const gap = gaps[Math.min(k, gaps.length - 1)];
            if (gap > 0) near.push(gap);
        }
    }
    return median(near);
}

interface Points2 {
    x: Float32Array;
    y: Float32Array;
}

/** 把挨得太近的点推开一点，只解决重叠，不改变大局 */
function loosen({ x, y }: Points2, apart: number, turns: number): void {
    const cells = new Map<number, number[]>();
    const cellOf = (i: number) =>
        (Math.floor(y[i] / apart) + 512) * 1024 +
        Math.floor(x[i] / apart) +
        512;
    for (let turn = 0; turn < turns; turn++) {
        cells.clear();
        for (let i = 0; i < x.length; i++) {
            const cell = cells.get(cellOf(i));
            if (cell) cell.push(i);
            else cells.set(cellOf(i), [i]);
        }
        let moved = false;
        const part = (i: number, j: number) => {
            let dx = x[j] - x[i];
            let dy = y[j] - y[i];
            const gap = Math.hypot(dx, dy);
            if (gap >= apart) return;
            if (gap < 1e-6) {
                // 完全重合时按下标给固定方向，每次打开结果都一样
                dx = Math.cos(i * 2.4) * 1e-6;
                dy = Math.sin(i * 2.4) * 1e-6;
            }
            const push = ((apart - gap) / Math.max(gap, 1e-6)) * 0.25;
            x[i] -= dx * push;
            y[i] -= dy * push;
            x[j] += dx * push;
            y[j] += dy * push;
            moved = true;
        };
        for (const [home, cell] of cells) {
            cell.forEach((i, at) => {
                for (const j of cell.slice(at + 1)) part(i, j);
                for (const step of [1, 1023, 1024, 1025])
                    for (const j of cells.get(home + step) ?? []) part(i, j);
            });
        }
        if (!moved) return;
    }
}

function boxOf({ x, y }: Points2, margin: number): Box {
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < x.length; i++) {
        box[0] = Math.min(box[0], x[i] - margin);
        box[1] = Math.min(box[1], y[i] - margin);
        box[2] = Math.max(box[2], x[i] + margin);
        box[3] = Math.max(box[3], y[i] + margin);
    }
    return box as unknown as Box;
}

/** 每篇到最近一篇的距离，取中位数 */
function nearest({ x, y }: Points2): number {
    const cells = createCells<number>(0.05);
    x.forEach((_, i) => cells.add(i, { x: x[i], y: y[i], w: 0, h: 0 }));
    const near = Array.from(x, (_, i) => {
        let least = Infinity;
        for (let r = 0.05; r < 3 && least > r; r *= 2)
            cells.visit(
                { x: x[i] - r, y: y[i] - r, w: r * 2, h: r * 2 },
                (j) => {
                    if (j !== i)
                        least = Math.min(
                            least,
                            Math.hypot(x[i] - x[j], y[i] - y[j]),
                        );
                },
            );
        return least;
    });
    return clamp(median(near), 0.012, 0.3);
}

/** 岛离画幅边的留白 */
const SHORE = 0.3;

export function meaning(chart: Chart): Layout {
    const { papers } = chart;
    const at = {
        x: Float32Array.from(papers, (paper) => paper.x),
        y: Float32Array.from(papers, (paper) => paper.y),
    };
    const [left, top, right, bottom] = boxOf(at, 0);
    const wide = (WORLD.width - SHORE * 2) / Math.max(right - left, 1e-6);
    const tall = (WORLD.height - SHORE * 2) / Math.max(bottom - top, 1e-6);
    const even = Math.min(wide, tall);
    // 只有几篇时不要拉到天边：相邻两篇隔一座小岛的距离就够
    const near = spacing(chart, at, 1) * even;
    const loose = near ? Math.min(1, 0.3 / near) : 0;
    // 长宽比不合时允许稍稍拉伸，超过两成就看得出变形
    const sx = Math.min(wide, even * 1.2) * loose;
    const sy = Math.min(tall, even * 1.2) * loose;
    for (let i = 0; i < papers.length; i++) {
        at.x[i] = (at.x[i] - (left + right) / 2) * sx;
        at.y[i] = (at.y[i] - (top + bottom) / 2) * sy;
    }
    loosen(at, clamp(0.95 / Math.sqrt(papers.length), 0.026, 0.13), 40);
    const reach = clamp(spacing(chart, at, 3) * 2.05 || 0.3, 0.1, 0.4);
    return {
        lens: "meaning",
        ...at,
        reach,
        near: nearest(at),
        box: boxOf(at, reach * 0.75),
    };
}

/**
 * 时间轴。论文多集中在最近几个月，均匀的刻度会让它们挤成一条线，
 * 所以六成宽度按论文多少分配，四成按时间均分；年份线因此有疏有密。
 */
export function timeScale(
    months: readonly number[],
    left: number,
    right: number,
): TimeScale {
    const first = Math.min(...months);
    const last = Math.max(...months, first + 5) + 1;
    const span = last - first;
    const heap = new Float64Array(span + 1);
    for (const month of months)
        // 一篇论文摊到前后几个月，避免某个月独占一大段
        for (let d = -2; d <= 2; d++)
            heap[clamp(month - first + d, 0, span - 1) + 1] += 3 - Math.abs(d);
    for (let i = 1; i <= span; i++) heap[i] += heap[i - 1];
    return {
        first,
        last,
        x(month) {
            const at = clamp(month - first, 0, span);
            const i = Math.min(span - 1, Math.floor(at));
            const share = heap[i] + (heap[i + 1] - heap[i]) * (at - i);
            return (
                left +
                (right - left) *
                    (0.4 * (at / span) + 0.6 * (share / heap[span]))
            );
        },
    };
}

const EDGE = WORLD.width / 2 - 0.16;
/** 年份不详的论文在时间轴最左边单独占一段 */
const UNDATED = 0.26;

function placeInTime({ papers }: Chart, x: Float32Array) {
    const months = papers.flatMap(({ month }) => month ?? []);
    if (!months.length) return undefined;
    const undated = months.length < papers.length ? UNDATED : 0;
    const scale = timeScale(months, -EDGE + 0.12 + undated, EDGE);
    for (const { index, month } of papers) {
        // 同一个月里按下标错开，点不会排成一条竖线
        const jitter = (index * 0.618) % 1;
        x[index] =
            month === undefined
                ? -EDGE + jitter * 0.12
                : scale.x(month + 0.2 + jitter * 0.6);
    }
    return scale;
}

/** 蜂群排布：横坐标不动，纵向找离中线最近的空位；两侧都满时选重叠最少的 */
function swarm(
    papers: readonly Paper[],
    { x, y }: Points2,
    middle: number,
    half: number,
    apart: number,
): void {
    const order = papers.map(({ index }) => index).sort((a, b) => x[a] - x[b]);
    order.forEach((i, at) => {
        let from = at;
        while (from > 0 && x[i] - x[order[from - 1]] < apart) from--;
        let best = middle;
        let least = Infinity;
        for (let lift = 0; lift <= half && least > 1e-4; lift += apart / 2)
            for (const place of lift
                ? [middle + lift, middle - lift]
                : [middle]) {
                let clash = 0;
                for (const j of order.slice(from, at))
                    clash += Math.max(
                        0,
                        apart - Math.hypot(x[i] - x[j], place - y[j]),
                    );
                if (clash >= least - 1e-6) continue;
                least = clash;
                best = place;
            }
        y[i] = best;
    });
}

export function time(chart: Chart, home: Layout): Layout {
    const { papers, isles } = chart;
    const at = {
        x: new Float32Array(papers.length),
        y: new Float32Array(papers.length),
    };
    const scale = placeInTime(chart, at.x);
    // 航道上下次序跟随语义镜头里的高低，点移动时少交叉
    const level = (isle: Isle) =>
        isle.papers.reduce((sum, { index }) => sum + home.y[index], 0) /
        isle.papers.length;
    const order = [...isles].sort((a, b) => level(a) - level(b));
    const weight = (isle: Isle) => 1.4 + Math.sqrt(isle.papers.length);
    const total = order.reduce((sum, isle) => sum + weight(isle), 0);
    const tall = Math.min(WORLD.height - 0.2, order.length * 0.42);
    const apart = clamp(0.95 / Math.sqrt(papers.length), 0.026, 0.1);
    let top = -tall / 2;
    const lanes = order.map((isle): Lane => {
        const height = (tall * weight(isle)) / total;
        const y = top + height / 2;
        swarm(isle.papers, at, y, height * 0.27, apart);
        top += height;
        return { isle, y, height };
    });
    const thin = Math.min(...lanes.map((lane) => lane.height));
    return {
        lens: "time",
        ...at,
        reach: clamp(thin * 0.5, 0.08, 0.2),
        near: nearest(at),
        box: [-EDGE - 0.1, -tall / 2 - 0.05, EDGE + 0.1, tall / 2 + 0.05],
        time: scale,
        lanes,
    };
}

export function citation(chart: Chart): Layout {
    const { papers } = chart;
    const at = {
        x: new Float32Array(papers.length),
        y: new Float32Array(papers.length),
    };
    const scale = placeInTime(chart, at.x);
    const most = Math.max(1, ...papers.map((paper) => paper.cited));
    const floor = 0.42;
    const tall = 1.24;
    const level = (count: number) => floor - Math.sqrt(count / most) * tall;
    const apart = clamp(0.8 / Math.sqrt(papers.length), 0.022, 0.07);
    for (const count of new Set(papers.map((paper) => paper.cited))) {
        const row = papers.filter((paper) => paper.cited === count);
        // 没被引用的最多，全部放在零线以下
        if (count === 0) swarm(row, at, floor + 0.24, 0.2, apart);
        else
            swarm(
                row,
                at,
                level(count),
                (level(count) - level(count + 1)) * 0.42,
                apart,
            );
    }
    const steps = [0, 1, 2, 4, 8, 16, 32, 64].filter((n) => n <= most);
    return {
        lens: "citation",
        ...at,
        reach: 0.1,
        near: nearest(at),
        box: [-EDGE - 0.1, floor - tall - 0.12, EDGE + 0.1, 0.92],
        time: scale,
        counts: steps.map((count) => ({ count, y: level(count) })),
    };
}
