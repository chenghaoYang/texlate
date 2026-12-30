// 按时间与按引用两种排列：横轴都是年月，分行画，照屏幕上能用的地方排满。没有日期的论文
// 不在时间轴上，单独占左边一列，不会被当成最早的。

import type { Rect } from "./cells";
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

/** 全图时能用多大一块地方，像素 */
export type Sheet = Pick<Rect, "w" | "h">;

/** 引用排列最多分几行 */
const MOST_ROWS = 7;
/** 一行至少多高，像素：按时间排列时写得下名字，按引用排列时还写得下篇数 */
const LINE = 16;
const TIER = 40;
/** 大方向的名字自己占这么高，地方紧时最少这么高；没有拆开的方向接在后面时，只空开一点 */
const HEAD = 24;
const LEAST_HEAD = 16;
const BREAK = 9;
/** 头一行上面、末一行下面各空多少，像素 */
const AROUND = 16;
/** 没有日期的那一列至少多宽，像素 */
const COLUMN = 56;
/** 只有几行时每行最多多高，世界坐标 */
const TALLEST = 0.42;

/** 画幅：长宽比照着能用的地方。px 是一像素合多少世界坐标 */
const pageOf = ({ w, h }: Sheet) => {
    const px = Math.min(WORLD.width / w, WORLD.height / h);
    return { width: w * px, height: h * px, px };
};
type Page = ReturnType<typeof pageOf>;

const boxOf = ({ width, height }: Page) =>
    [-width / 2, -height / 2, width / 2, height / 2] as const;

/**
 * 时间轴。论文多集中在最近几个月，均匀的刻度会让它们挤成一条线，
 * 所以六成宽度按论文多少分配，四成按时间均分；年份线因此有疏有密。
 * 至少画半年，不够的往前补，不画还没到的月份。
 */
export function timeScale(
    months: readonly number[],
    left: number,
    right: number,
): TimeScale {
    const last = Math.max(...months) + 1;
    const first = Math.min(...months, last - 6);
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

/** 填好横坐标。reach 是一篇论文撑起的陆地半径，画幅两边与那一列都要容得下它 */
function placeInTime(
    { papers }: Chart,
    x: Float32Array,
    reach: number,
    { width, px }: Page,
): Pick<Layout, "time" | "undated"> {
    const months = papers.flatMap(({ month }) => month ?? []);
    const edge = width / 2 - reach * 0.75;
    const wide = Math.max(width * 0.085, reach * 1.8, COLUMN * px);
    const undated =
        months.length < papers.length
            ? ([-edge, -edge + wide] as const)
            : undefined;
    const time = months.length
        ? timeScale(months, undated ? undated[1] + reach + 0.04 : -edge, edge)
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
    // 行再矮，也有上下两处可以错开
    const step = Math.min(apart / 2, half);
    order.forEach((i, at) => {
        let from = at;
        while (from > 0 && x[i] - x[order[from - 1]] < apart) from--;
        let best = middle;
        let least = Infinity;
        for (let lift = 0; lift <= half && least > 1e-4; lift += step)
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

const sum = (list: readonly number[]): number =>
    list.reduce((a, b) => a + b, 0);

/**
 * 从上到下排好各行，一共 tall 高：每行先给 least，余下的照 weigh 分。gaps 是各行上面
 * 另外空出多少。
 */
function stack<T extends Pick<Row, "papers">>(
    list: readonly T[],
    tall: number,
    least: number,
    weigh: (row: T) => number,
    gaps: readonly number[] = list.map(() => 0),
): (T & Row)[] {
    const free = tall - sum(gaps);
    const each = Math.min(least, free / list.length);
    const share = (free - each * list.length) / sum(list.map(weigh));
    let top = -tall / 2;
    return list.map((row, i) => {
        const height = each + share * weigh(row);
        top += gaps[i] + height;
        return { ...row, height, y: top - height / 2 };
    });
}
const topOf = ({ y, height }: Row): number => y - height / 2;

export function time(chart: Chart, home: Layout, sheet: Sheet): Layout {
    const { papers, isles } = chart;
    const at = blank(chart);
    const page = pageOf(sheet);
    const { width, height, px } = page;
    // 上下次序跟随语义镜头里的高低，点移动时少交叉；同一大方向的几座岛挨着
    const level = (list: readonly Paper[]) =>
        sum(list.map(({ index }) => home.y[index])) / list.length;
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
    const room = height - AROUND * 2 * px;
    const wanted = order.map(({ field }, i) =>
        field === (order[i - 1]?.field ?? "") ? 0 : field ? HEAD : BREAK,
    );
    // 先保证每行写得下自己的名字，余下的分一些给大方向的名字；太矮时它不单独占行
    const spare = room / px - order.length * LINE;
    const tight = clamp((0.4 * spare) / sum(wanted), LEAST_HEAD / HEAD, 1);
    const headed = sum(wanted) * tight <= spare;
    const gaps = wanted.map((gap) => (headed ? gap * tight * px : 0));
    const rows = stack(
        order.map((isle) => ({ isle, papers: isle.papers })),
        Math.min(room, sum(gaps) + order.length * TALLEST),
        LINE * px,
        (row) => Math.sqrt(row.papers.length),
        gaps,
    );
    const usual = sum(rows.map((row) => row.height)) / rows.length;
    // 陆地占半行多一点；行矮时也不能小到点露在水里，上下两行就挤着一点
    const reach = clamp(usual * 0.55, Math.min(0.08, usual), 0.2);
    const across = placeInTime(chart, at.x, reach, page);
    const apart = clamp(
        0.42 * Math.sqrt((width * room) / papers.length),
        0.022,
        0.1,
    );
    for (const row of rows)
        swarm(row.papers, at, row.y, row.height * 0.3, apart);
    return {
        lens: "time",
        ...at,
        ...across,
        reach,
        near: nearest(at),
        box: boxOf(page),
        rows,
        heads: rows.flatMap((row, i) =>
            gaps[i] && row.isle.field
                ? { name: row.isle.field, y: topOf(row) }
                : [],
        ),
        rules: rows.flatMap((row, i) =>
            i && gaps[i] ? topOf(row) - gaps[i] : [],
        ),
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

export function citation(chart: Chart, sheet: Sheet): Layout {
    const { papers } = chart;
    const at = blank(chart);
    const page = pageOf(sheet);
    const { width, height, px } = page;
    const across = placeInTime(chart, at.x, 0.1, page);
    const tiers = tiersOf(papers);
    const tall = Math.min(height, 0.5 + tiers.length * 0.35);
    const rows = stack(tiers, tall, TIER * px, (row) => row.papers.length);
    const apart = clamp(
        0.4 * Math.sqrt((width * tall) / papers.length),
        0.022,
        0.13,
    );
    for (const row of rows)
        swarm(row.papers, at, row.y, row.height * 0.4, apart);
    return {
        lens: "citation",
        ...at,
        ...across,
        reach: 0.1,
        near: nearest(at),
        box: boxOf(page),
        rows,
        rules: rows.slice(1).map(topOf),
    };
}
