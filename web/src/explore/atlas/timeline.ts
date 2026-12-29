// 按时间与按引用两种排列：横轴都是年月，分行画。没有日期的论文不在时间轴上，
// 单独占左边一列，不会被当成最早的。

import type { Chart, Isle, Paper } from "./chart";
import { WORLD } from "./field";
import {
    nearest,
    type Layout,
    type Points2,
    type Row,
    type TimeScale,
} from "./lenses";
import { clamp } from "./motion";

/** 点画到离中心多远为止 */
const EDGE = WORLD.width / 2 - 0.16;
/** 各行一共多高 */
const TALL = WORLD.height - 0.2;
/** 引用排列最多分几行 */
const MOST_ROWS = 7;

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

/** 填好横坐标。reach 是一篇论文撑起的陆地半径，那一列要容得下它 */
function placeInTime(
    { papers }: Chart,
    x: Float32Array,
    reach: number,
): Pick<Layout, "time" | "undated"> {
    const months = papers.flatMap(({ month }) => month ?? []);
    const wide = clamp(reach * 1.8, 0.24, 0.36);
    const undated =
        months.length < papers.length
            ? ([-EDGE, -EDGE + wide] as const)
            : undefined;
    const time = months.length
        ? timeScale(months, undated ? undated[1] + reach + 0.04 : -EDGE, EDGE)
        : undefined;
    const middle = undated && time ? (undated[0] + undated[1]) / 2 : 0;
    const waiting = new Map<number, number>();
    for (const { index, month, isle } of papers) {
        if (month !== undefined) {
            // 同一个月里按下标错开，点不会排成一条竖线
            x[index] = time!.x(month + 0.2 + ((index * 0.618) % 1) * 0.6);
            continue;
        }
        // 同一行里只有一篇时居中，多了再左右错开
        const k = waiting.get(isle) ?? 0;
        waiting.set(isle, k + 1);
        x[index] = middle + (((0.5 + k * 0.618) % 1) - 0.5) * wide * 0.7;
    }
    return { time, undated: time && undated };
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

const blank = ({ papers }: Chart): Points2 => ({
    x: new Float32Array(papers.length),
    y: new Float32Array(papers.length),
});

/** 从上到下排好各行，tall 是总高，weigh 决定各占多少 */
function stack<T extends Pick<Row, "papers">>(
    list: readonly T[],
    tall: number,
    weigh: (row: T) => number,
): (T & Row)[] {
    const total = list.reduce((sum, row) => sum + weigh(row), 0);
    let top = -tall / 2;
    return list.map((row) => {
        const height = (tall * weigh(row)) / total;
        top += height;
        return { ...row, height, y: top - height / 2 };
    });
}

export function time(chart: Chart, home: Layout): Layout {
    const { papers, isles } = chart;
    const at = blank(chart);
    // 上下次序跟随语义镜头里的高低，点移动时少交叉；同一大方向的几座岛挨着
    const level = (list: readonly Paper[]) =>
        list.reduce((sum, { index }) => sum + home.y[index], 0) / list.length;
    const field = (isle: Isle) => isle.field || isle.id;
    const levels = new Map(
        isles.map((isle) => [
            field(isle),
            level(
                isles.flatMap((other) =>
                    field(other) === field(isle) ? other.papers : [],
                ),
            ),
        ]),
    );
    const order = [...isles].sort(
        (a, b) =>
            levels.get(field(a))! - levels.get(field(b))! ||
            level(a.papers) - level(b.papers),
    );
    const rows = stack(
        order.map((isle) => ({ isle, papers: isle.papers })),
        Math.min(TALL, order.length * 0.42),
        (row) => 1.4 + Math.sqrt(row.papers.length),
    );
    const thin = Math.min(...rows.map(({ height }) => height));
    const reach = clamp(thin * 0.5, 0.08, 0.2);
    const across = placeInTime(chart, at.x, reach);
    const apart = clamp(0.95 / Math.sqrt(papers.length), 0.026, 0.1);
    for (const row of rows)
        swarm(row.papers, at, row.y, row.height * 0.27, apart);
    const tall = rows.reduce((sum, { height }) => sum + height, 0);
    const aside = EDGE + reach * 0.75;
    return {
        lens: "time",
        ...at,
        ...across,
        reach,
        cut: reach / 0.3,
        near: nearest(at),
        box: [-aside, -tall / 2 - 0.05, aside, tall / 2 + 0.05],
        rows,
    };
}

/** 被引篇数相同的放一行。行太多时，把相邻而论文最少的两行并到一起，没被引用的始终单独一行 */
export function tiersOf(
    papers: readonly Paper[],
): { cited: readonly [number, number]; papers: Paper[] }[] {
    const counts = new Map<number, Paper[]>();
    for (const paper of papers)
        counts.set(paper.cited, [...(counts.get(paper.cited) ?? []), paper]);
    const tiers = [...counts]
        .sort(([a], [b]) => b - a)
        .map(([count, papers]) => ({
            cited: [count, count] as readonly [number, number],
            papers,
        }));
    const both = (i: number) =>
        tiers[i + 1]?.cited[0]
            ? tiers[i].papers.length + tiers[i + 1].papers.length
            : Infinity;
    while (tiers.length > MOST_ROWS) {
        const at = tiers.reduce(
            (best, _, i) => (both(i) < both(best) ? i : best),
            0,
        );
        const [high, low] = [tiers[at], tiers[at + 1]];
        tiers.splice(at, 2, {
            cited: [low.cited[0], high.cited[1]],
            papers: [...high.papers, ...low.papers],
        });
    }
    return tiers;
}

export function citation(chart: Chart): Layout {
    const { papers } = chart;
    const at = blank(chart);
    const across = placeInTime(chart, at.x, 0.1);
    const tiers = tiersOf(papers);
    const tall = Math.min(TALL, 0.5 + tiers.length * 0.35);
    // 行高按论文数分，再少也写得下行首的名字
    const least = papers.length * 0.09;
    const rows = stack(tiers, tall, (row) => least + row.papers.length);
    const apart = clamp(0.9 / Math.sqrt(papers.length), 0.022, 0.13);
    for (const row of rows)
        swarm(row.papers, at, row.y, row.height * 0.4, apart);
    return {
        lens: "citation",
        ...at,
        ...across,
        reach: 0.1,
        cut: 1,
        near: nearest(at),
        box: [-EDGE - 0.06, -tall / 2, EDGE + 0.06, tall / 2],
        rows,
    };
}
