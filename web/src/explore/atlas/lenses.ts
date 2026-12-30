// 三个镜头的坐标。同一批论文，三种排法：
//   语义：越近越像；时间：横轴年月，每个方向一行；引用：横轴年月，被引越多越靠上。
// 都落在同一张世界画幅里，切换镜头只是把点移动过去。后两种在 timeline.ts。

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

/** 时间与引用两种排列里的一行，名字写在行首 */
export interface Row {
    y: number;
    height: number;
    papers: readonly Paper[];
    /** 按时间排列：这一行是哪座岛 */
    isle?: Isle;
    /** 按引用排列：这一行被几篇到几篇引用 */
    cited?: readonly [number, number];
}

export interface Layout {
    lens: Lens;
    x: Float32Array;
    y: Float32Array;
    /** 一篇论文撑起的陆地半径 */
    reach: number;
    /** 相邻两篇一般隔多远 */
    near: number;
    /** 全图时要放下的范围 */
    box: Box;
    time?: TimeScale;
    rows?: Row[];
    /** 按时间排列：大方向的名字，y 是它名下第一行的上沿，字写在那里往上一点 */
    heads?: readonly { name: string; y: number }[];
    /** 在哪些高度画横线，把几行隔成一组 */
    rules?: readonly number[];
    /** 没有日期的论文单独占一列，左右到哪里 */
    undated?: readonly [number, number];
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

export interface Points2 {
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
export function nearest({ x, y }: Points2): number {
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
