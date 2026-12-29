// 岛名放在哪里。只有两种位置：压在自己的岛上，或者紧贴自己的岸；碰到别的岛一概不行，
// 所以一眼就知道名字是谁的。在合格的位置里挑压住论文最少、最靠近岛心的。
// 压住的点退淡（见 veil）；怎么都放不下的，放大到放得下时才写。

import { overlaps, type Rect } from "./cells";
import type { Isle, Paper } from "./chart";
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
    /** 名字的中心，世界坐标 */
    at: Point;
    /** 用第几种写法 */
    form: number;
    /** 从多大的比例起写得下；全图就写得下的是 0 */
    from: number;
}

/** 名字离别的岛、别的名字至少这么远，像素 */
const APART = 6;
/** 大半伸出岸外时，离自己的岸最多这么远，离别的岛至少这么远，像素 */
const TOUCH = 4;
const ALOOF = 14;
/** 有这么大一部分在岸上，就算压在岛上 */
const ASHORE = 0.35;
/** 名字与论文点之间留的空，像素 */
const AIR = 3;
/** 每隔这么远试一处，像素 */
const STRIDE = 8;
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
}

/** 大岛先挑。返回值与 isles 一一对应，放大也放不下的缺省 */
export function seats(site: Site): (Seat | undefined)[] {
    const { isles, papers, coast, scale, frame, marks, lines } = site;
    const { x, y } = site.layout;
    const taken: Rect[] = marks.map(([mx, my]) => {
        const r = 15 / scale;
        return { x: mx - r, y: my - r, w: r * 2, h: r * 2 };
    });
    const land = tally(coast, (owner) => owner >= 0);
    const cell = coast.step * coast.step;

    const settle = (isle: Isle, zoom: number): Seat | undefined => {
        const extent = extentOf(coast, isle.index);
        if (!extent) return undefined;
        const [left, top, right, bottom] = extent;
        const [wide, tall] = [right - left, bottom - top];
        const px = 1 / (scale * zoom);
        const own = tally(coast, (owner) => owner === isle.index);
        const near = papers.filter(
            ({ index }) =>
                x[index] > left - 0.6 &&
                x[index] < right + 0.6 &&
                y[index] > top - 0.3 &&
                y[index] < bottom + 0.3,
        );
        /** 这块地方能不能写；只看别的岛和自己的岸 */
        const allowed = (rect: Rect, share: number): boolean =>
            rect.x >= frame[0] &&
            rect.y >= frame[1] &&
            rect.x + rect.w <= frame[2] &&
            rect.y + rect.h <= frame[3] &&
            land(rect, APART * px) <= own(rect, APART * px) &&
            (share >= ASHORE ||
                (own(rect, TOUCH * px) > 0 &&
                    land(rect, ALOOF * px) <= own(rect, ALOOF * px)));
        let best: Seat | undefined;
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
                const share = Math.min(1, (own(rect) * cell) / (w * h));
                let cost =
                    form.handicap +
                    (1 - share) * 2.4 +
                    Math.hypot(
                        (mx - (left + right) / 2) / (wide / 2),
                        (my - (top + bottom) / 2) / (tall / 2),
                    ) *
                        0.9;
                if (cost >= least || !allowed(rect, share)) continue;
                if (taken.some((other) => overlaps(grown(rect, px), other)))
                    continue;
                for (const paper of near) {
                    const air = (site.radius(paper) + AIR) * px;
                    if (
                        Math.abs(x[paper.index] - mx) < w / 2 + air &&
                        Math.abs(y[paper.index] - my) < h / 2 + air
                    )
                        cost += 0.45 + paper.r * 0.05;
                }
                for (const [lx, ly] of lines)
                    if (Math.abs(lx - mx) < w / 2 && Math.abs(ly - my) < h / 2)
                        cost += 0.4;
                if (cost >= least) continue;
                least = cost;
                best = {
                    at: [mx, my],
                    form: index,
                    from: zoom > 1 ? scale * zoom : 0,
                };
            }
        });
        if (best) {
            const { w, h } = site.forms[isle.index][best.form];
            const [mx, my] = best.at;
            taken.push({
                x: mx - (w / 2) * px,
                y: my - (h / 2) * px,
                w: w * px,
                h: h * px,
            });
        }
        return best;
    };

    const out: (Seat | undefined)[] = isles.map(() => undefined);
    const order = [...isles].sort((a, b) => b.papers.length - a.papers.length);
    for (const zoom of [1, ...LATER])
        for (const isle of order) out[isle.index] ??= settle(isle, zoom);
    return out;
}

/** 名字连同四周必须留的空 */
const grown = ({ x, y, w, h }: Rect, px: number): Rect => ({
    x: x - APART * px,
    y: y - APART * px,
    w: w + APART * 2 * px,
    h: h + APART * 2 * px,
});

/** 一篇论文在哪段比例里被岛名压着；不会被压着的是空区间 */
export interface Veil {
    from: Float32Array;
    to: Float32Array;
}

/**
 * names 是写出来的岛名：中心的世界坐标、像素尺寸、在哪段比例里显示。
 * 名字尺寸固定，放大时压住的点越来越少，所以一篇只需要记一段。
 */
export function veil(
    names: readonly {
        x: number;
        y: number;
        w: number;
        h: number;
        from: number;
        to: number;
    }[],
    papers: readonly Paper[],
    { x, y }: Layout,
): Veil {
    const from = new Float32Array(papers.length);
    const to = new Float32Array(papers.length);
    for (const name of names)
        for (const { index, r } of papers) {
            const until = Math.min(
                (name.w / 2 + r) / Math.abs(x[index] - name.x),
                (name.h / 2 + r) / Math.abs(y[index] - name.y),
                name.to,
            );
            if (until <= Math.max(name.from, to[index])) continue;
            from[index] = name.from;
            to[index] = until;
        }
    return { from, to };
}
