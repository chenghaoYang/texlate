// 岛名放在哪里。只有两种位置：压在自己的岛上，或者紧贴自己的岸；碰到别的岛一概不行，
// 所以一眼就知道名字是谁的。在合格的位置里挑压住论文最少、最靠近岛心的。
// 压住的点藏起来（见 veil.ts）；怎么都放不下的，放大到放得下时才写。

import { overlaps, type Rect } from "./cells";
import { dotSize, type Isle, type Paper } from "./chart";
import { extentOf, type Coast } from "./coast";
import type { Point } from "./curve";
import type { Box, Layout } from "./lenses";

/** 岛名的一种写法有多大，像素；handicap 越大越不想用 */
export interface Form {
    w: number;
    h: number;
    handicap: number;
}

export interface Seat {
    /** 名字底下自己的岸，世界坐标；放大以后名字跟着它走，不会漂到水中央 */
    at: Point;
    /** 名字的中心离它多远，像素 */
    lean: Point;
    /** 用第几种写法 */
    form: number;
    /** 从多大的比例起写得下；全图就写得下的是 0 */
    from: number;
    /** 压着或挨着几个点 */
    pressed: number;
    /** 认得出是不是同一处：岸退了一点、名字没有挪时不变 */
    place: string;
}

/** 名字离别的岛、别的名字至少这么远，像素 */
const APART = 6;
/** 大半伸出岸外时，离自己的岸最多这么远，离别的岛至少这么远，像素 */
const TOUCH = 4;
const ALOOF = 14;
/** 有这么大一部分在岸上，就算压在岛上 */
const ASHORE = 0.35;
/** 名字四周给论文点留的空，像素；再近，点看上去就像字的一部分 */
export const AIR = 8;
/** 压住或挨着一个点有多不想要；点越大越不想 */
const PRESSED = 3;
const BIGGEST = dotSize("library", 1);
/** 每隔这么远试一处，像素 */
const STRIDE = 8;
/** 离原来的位置这么远，和离岛心有半座岛那么远一样不想要；世界坐标 */
const ASTRAY = 0.15;
/** 原来的位置，压着的点不超过当初的这么多倍就还算摆得下 */
const LOADED = 1.5;
/** 全图放不下时，依次试放大到这些倍数 */
const LATER = [1.3, 1.7, 2.2, 3] as const;

/** 一块矩形里有几格满足条件，用二维前缀和，查一次只要四个数 */
function tally(
    { cols, rows, step, left, top, isle }: Coast,
    hit: (owner: number) => boolean,
) {
    const wide = cols + 1;
    const sums = new Int32Array(wide * (rows + 1));
    for (let j = 0; j < rows; j++) {
        let row = 0;
        for (let i = 0; i < cols; i++) {
            if (hit(isle[j * cols + i])) row++;
            sums[(j + 1) * wide + i + 1] = sums[j * wide + i + 1] + row;
        }
    }
    const column = (x: number) =>
        Math.max(0, Math.min(cols, Math.round((x - left) / step)));
    const line = (y: number) =>
        Math.max(0, Math.min(rows, Math.round((y - top) / step)));
    return ({ x, y, w, h }: Rect, more = 0): number => {
        const [a, c] = [column(x - more), column(x + w + more)];
        const [b, d] = [line(y - more) * wide, line(y + h + more) * wide];
        return sums[d + c] - sums[b + c] - sums[d + a] + sums[b + a];
    };
}

export interface Site {
    isles: readonly Isle[];
    papers: readonly Paper[];
    layout: Layout;
    coast: Coast;
    /** 各岛岛名的几种写法，从最想用的到最将就的 */
    forms: readonly (readonly Form[])[];
    /** 全图的比例，以及那时各点的半径 */
    scale: number;
    radius(paper: Paper): number;
    /** 全图时看得见的范围，名字不能伸出去 */
    frame: Box;
    /** 问号，以及航线经过的点 */
    marks: readonly Point[];
    lines: readonly Point[];
    /**
     * 以前挑好的几份，先试前面的：还摆得下的留在原处，摆不下的在第一份的近旁另找地方。
     * 后面几份是临时待过的，多压住几个点也留着，免得总在挪
     */
    settled: readonly (readonly (Seat | undefined)[])[];
}

/**
 * 大岛先挑。返回值与 isles 一一对应，放大也放不下的缺省。一座大岛要试几千处，所以每座岛
 * 停一下，由调用方决定一帧做多少
 */
export function* seats(site: Site): Generator<void, (Seat | undefined)[]> {
    const { isles, papers, coast, scale, frame, marks, lines } = site;
    const { x, y } = site.layout;
    const taken: Rect[] = marks.map(([mx, my]) => {
        const r = 15 / scale;
        return { x: mx - r, y: my - r, w: r * 2, h: r * 2 };
    });
    const land = tally(coast, (owner) => owner >= 0);
    const owned = isles.map(({ index }) =>
        tally(coast, (owner) => owner === index),
    );
    const cell = coast.step * coast.step;
    /** 有多大一部分在自己的岸上 */
    const ashore = ({ index }: Isle, rect: Rect): number =>
        Math.min(1, (owned[index](rect) * cell) / (rect.w * rect.h));
    /**
     * 这块地方能不能写：不出画面，离别的岛 apart 像素，压在自己的岛上或者紧贴着岸；
     * px 是一像素多长
     */
    const allowed = (
        { index }: Isle,
        rect: Rect,
        share: number,
        px: number,
        apart = APART,
    ): boolean => {
        const own = owned[index];
        return (
            rect.x >= frame[0] &&
            rect.y >= frame[1] &&
            rect.x + rect.w <= frame[2] &&
            rect.y + rect.h <= frame[3] &&
            land(rect, apart * px) <= own(rect, apart * px) &&
            (share >= ASHORE ||
                (own(rect, TOUCH * px) > 0 &&
                    land(rect, ALOOF * px) <= own(rect, ALOOF * px)))
        );
    };
    const crowded = (rect: Rect, px: number): boolean =>
        taken.some((other) => overlaps(grown(rect, px), other));
    /** 名字压着或挨着这个点；点心离名字的框多远，在框里时小于零 */
    const presses = (rect: Rect, paper: Paper, px: number): boolean =>
        Math.max(
            Math.abs(x[paper.index] - rect.x - rect.w / 2) - rect.w / 2,
            Math.abs(y[paper.index] - rect.y - rect.h / 2) - rect.h / 2,
        ) <
        (site.radius(paper) + AIR) * px;
    const loadOf = (rect: Rect, px: number): number =>
        papers.filter((paper) => presses(rect, paper, px)).length;

    /** 名字系在底下自己的岸上 */
    const tied = (
        { index }: Isle,
        rect: Rect,
        px: number,
    ): Pick<Seat, "at" | "lean"> => {
        const at = shoreUnder(coast, index, rect, TOUCH * px);
        return {
            at,
            lean: [
                (rect.x + rect.w / 2 - at[0]) / px,
                (rect.y + rect.h / 2 - at[1]) / px,
            ],
        };
    };

    const settle = (isle: Isle, zoom: number): Seat | undefined => {
        const extent = extentOf(coast, isle.index);
        if (!extent) return undefined;
        const [left, top, right, bottom] = extent;
        const [wide, tall] = [right - left, bottom - top];
        const px = 1 / (scale * zoom);
        const near = papers.filter(
            ({ index }) =>
                x[index] > left - 0.6 &&
                x[index] < right + 0.6 &&
                y[index] > top - 0.3 &&
                y[index] < bottom + 0.3,
        );
        // 第一次挑离岛心近的；原来有位置只是现在摆不下，就挑离那里近的
        const old = site.settled[0]?.[isle.index];
        const [ideal, slack]: [Point, Point] = old
            ? [
                  [
                      old.at[0] + old.lean[0] / scale,
                      old.at[1] + old.lean[1] / scale,
                  ],
                  [ASTRAY, ASTRAY],
              ]
            : [
                  [(left + right) / 2, (top + bottom) / 2],
                  [wide / 2, tall / 2],
              ];
        let best: { rect: Rect; form: number } | undefined;
        let least = Infinity;
        site.forms[isle.index].forEach((form, index) => {
            const w = form.w * px;
            const h = form.h * px;
            const across = Math.ceil((wide + w) / (STRIDE * px));
            const down = Math.ceil((tall + h) / (STRIDE * px));
            for (let at = 0; at <= across * down; at++) {
                const rect = {
                    x: left - w + ((at % across) / across) * (wide + w),
                    y: top - h + (Math.floor(at / across) / down) * (tall + h),
                    w,
                    h,
                };
                const mx = rect.x + w / 2;
                const my = rect.y + h / 2;
                const share = ashore(isle, rect);
                let cost =
                    form.handicap +
                    (1 - share) * 2.4 +
                    Math.hypot(
                        (mx - ideal[0]) / slack[0],
                        (my - ideal[1]) / slack[1],
                    ) *
                        0.9;
                if (cost >= least || !allowed(isle, rect, share, px)) continue;
                if (crowded(rect, px)) continue;
                for (const paper of near)
                    if (presses(rect, paper, px))
                        cost += PRESSED + (paper.r / BIGGEST) ** 2 * 1.6;
                for (const [lx, ly] of lines)
                    if (Math.abs(lx - mx) < w / 2 && Math.abs(ly - my) < h / 2)
                        cost += 0.4;
                if (cost >= least) continue;
                least = cost;
                best = { rect, form: index };
            }
        });
        if (!best) return undefined;
        const { rect, form } = best;
        taken.push(rect);
        return {
            ...tied(isle, rect, px),
            form,
            from: zoom > 1 ? scale * zoom : 0,
            pressed: loadOf(rect, px),
            place: `${rect.x.toFixed(3)},${rect.y.toFixed(3)}`,
        };
    };

    const out: (Seat | undefined)[] = isles.map(() => undefined);
    const order = [...isles].sort((a, b) => b.papers.length - a.papers.length);
    const px = 1 / scale;
    site.settled.forEach((known, nth) => {
        for (const isle of order) {
            const seat = known[isle.index];
            if (out[isle.index] || !seat || seat.from) continue;
            const form = site.forms[isle.index][seat.form];
            const [w, h] = [form.w * px, form.h * px];
            const rect = {
                x: seat.at[0] + seat.lean[0] * px - w / 2,
                y: seat.at[1] + seat.lean[1] * px - h / 2,
                w,
                h,
            };
            // 已经写在那里的，别的岛靠近一点也不挪，碰到了才挪
            if (
                crowded(rect, px) ||
                !allowed(isle, rect, ashore(isle, rect), px, 0) ||
                (!nth && loadOf(rect, px) > seat.pressed * LOADED)
            )
                continue;
            taken.push(rect);
            // 原来系着的那块地已经在水下，换一块系
            out[isle.index] =
                coast.at(...seat.at) === isle.index
                    ? seat
                    : { ...seat, ...tied(isle, rect, px) };
        }
    });
    for (const zoom of [1, ...LATER])
        for (const isle of order) {
            if (out[isle.index]) continue;
            out[isle.index] = settle(isle, zoom);
            yield;
        }
    return out;
}

/** 这块地方和它四周 more 以内，自己的陆地的中心 */
function shoreUnder(
    { cols, rows, step, left, top, isle }: Coast,
    owner: number,
    { x, y, w, h }: Rect,
    more: number,
): Point {
    let [sumX, sumY, count] = [0, 0, 0];
    for (let j = 0; j < rows; j++) {
        const cy = top + (j + 0.5) * step;
        if (Math.abs(cy - y - h / 2) > h / 2 + more) continue;
        for (let i = 0; i < cols; i++) {
            const cx = left + (i + 0.5) * step;
            if (
                isle[j * cols + i] !== owner ||
                Math.abs(cx - x - w / 2) > w / 2 + more
            )
                continue;
            sumX += cx;
            sumY += cy;
            count++;
        }
    }
    return count ? [sumX / count, sumY / count] : [x + w / 2, y + h / 2];
}

/** 名字连同四周必须留的空 */
const grown = ({ x, y, w, h }: Rect, px: number): Rect => ({
    x: x - APART * px,
    y: y - APART * px,
    w: w + APART * 2 * px,
    h: h + APART * 2 * px,
});
