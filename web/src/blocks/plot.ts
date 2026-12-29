// 图的公共计算：文字宽度估计、标签避让、键盘走点。不依赖 DOM。

import { titleWords } from "../text/typeset";

const WIDE =
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}，。、：；！？（）「」]/u;
const NARROW = /[ilIjtf.,:;'|()[\]\s·]/u;
const BROAD = /[A-Zmw%@&+=×−]/u;

/** 估计一行字占的宽度，略偏宽；用来给坐标轴和线尾的名字留位置 */
export function textWidth(text: string, size: number): number {
    let em = 0;
    for (const char of text)
        em += WIDE.test(char)
            ? 1
            : NARROW.test(char)
              ? 0.34
              : BROAD.test(char)
                ? 0.72
                : 0.58;
    return Math.ceil(em * size);
}

/** 按词折行时要占几行；一个词比一行还长时照样占满几行 */
export function wrappedLines(
    text: string,
    size: number,
    width: number,
): number {
    let lines = 1;
    let used = 0;
    for (const word of titleWords(text).flatMap(
        (part) => part.match(/\s*[^\s-]+-*/g) ?? [],
    )) {
        const wide = textWidth(word, size);
        if (used && used + wide > width) {
            lines++;
            used = 0;
        }
        lines += Math.max(0, Math.ceil(wide / width) - 1);
        used += wide > width ? wide % width : wide;
    }
    return lines;
}

/** 把挤在一起的标签上下推开，保持原来的先后，并留在 [min, max] 之内 */
export function spread(
    places: readonly number[],
    gap: number,
    min: number,
    max: number,
): number[] {
    const order = places.map((_, i) => i).sort((a, b) => places[a] - places[b]);
    const out = [...places];
    let edge = min;
    for (const i of order) {
        out[i] = Math.max(out[i], edge);
        edge = out[i] + gap;
    }
    edge = max;
    for (const i of order.reverse()) {
        out[i] = Math.min(out[i], edge);
        edge = out[i] - gap;
    }
    return out;
}

/** 离 value 最近的一项的序号 */
export function nearest(values: readonly number[], value: number): number {
    let best = -1;
    let gap = Infinity;
    values.forEach((item, i) => {
        const away = Math.abs(item - value);
        if (away < gap) [best, gap] = [i, away];
    });
    return best;
}

/** 方向键换成下一个序号；columns 是一行几格。与图无关的按键返回空 */
export function walk(
    key: string,
    at: number,
    count: number,
    columns = 1,
): number | undefined {
    if (key === "Home") return 0;
    if (key === "End") return count - 1;
    const move = {
        ArrowRight: 1,
        ArrowLeft: -1,
        ArrowDown: columns,
        ArrowUp: -columns,
    }[key];
    if (move === undefined) return undefined;
    if (at < 0) return move > 0 ? 0 : count - 1;
    // 左右移动不跨行，免得从一行末尾跳到下一行开头
    if (columns > 1 && Math.abs(move) === 1) {
        const column = (at % columns) + move;
        if (column < 0 || column >= columns) return at;
    }
    const next = at + move;
    return next < 0 || next >= count ? at : next;
}

/** 依次出现的各项，去重并保持先后 */
export const distinct = <T>(items: readonly T[]): T[] => [...new Set(items)];

export interface Spot {
    x: number;
    y: number;
    r: number;
    /** 名字的宽度 */
    width: number;
}
export interface LabelPlace {
    x: number;
    y: number;
    side: "right" | "left" | "top" | "bottom";
}
export interface Area {
    left: number;
    right: number;
    top: number;
    bottom: number;
}

const LABEL_HEIGHT = 16;

export const overlaps = (a: Area, b: Area): boolean =>
    a.left < b.right &&
    b.left < a.right &&
    a.top < b.bottom &&
    b.top < a.bottom;

/** 一条折线沿途的小方块，给名字避让用 */
export const along = (
    points: readonly { x: number; y: number }[],
    every = 6,
): Area[] =>
    points.slice(1).flatMap((to, i) => {
        const from = points[i];
        const count = Math.ceil(
            Math.hypot(to.x - from.x, to.y - from.y) / every,
        );
        return Array.from({ length: count + 1 }, (_, k) => {
            const x = from.x + ((to.x - from.x) * k) / Math.max(1, count);
            const y = from.y + ((to.y - from.y) * k) / Math.max(1, count);
            return { left: x - 1, right: x + 1, top: y - 1, bottom: y + 1 };
        });
    });

/**
 * 依次给每个点的名字找一侧空位。四侧都会压到别的点或名字时留空；
 * soft 是线和角落里的小字，能避就避，避不开也照写。
 */
export function placeLabels(
    spots: readonly Spot[],
    order: readonly number[],
    bounds: Area,
    soft: readonly Area[] = [],
): (LabelPlace | undefined)[] {
    const taken: Area[] = spots.map((spot) => ({
        left: spot.x - spot.r,
        right: spot.x + spot.r,
        top: spot.y - spot.r,
        bottom: spot.y + spot.r,
    }));
    const out: (LabelPlace | undefined)[] = spots.map(() => undefined);
    for (const i of order) {
        const { x, y, r, width } = spots[i];
        const off = r + 6;
        const half = LABEL_HEIGHT / 2;
        const tries: [LabelPlace["side"], number, number, Area][] = [
            ["right", x + off, y, box(x + off, y - half, width)],
            ["left", x - off, y, box(x - off - width, y - half, width)],
            ["top", x, y - off, box(x - width / 2, y - off - half * 2, width)],
            ["bottom", x, y + off, box(x - width / 2, y + off, width)],
        ];
        const free = tries.filter(
            ([, , , area]) =>
                area.left >= bounds.left &&
                area.right <= bounds.right &&
                area.top >= bounds.top &&
                area.bottom <= bounds.bottom &&
                !taken.some((other, j) => j !== i && overlaps(area, other)),
        );
        const clear = free.find(
            ([, , , area]) => !soft.some((other) => overlaps(area, other)),
        );
        const spot = clear ?? free[0];
        if (!spot) continue;
        out[i] = { side: spot[0], x: spot[1], y: spot[2] };
        taken.push(spot[3]);
    }
    return out;
}

const box = (left: number, top: number, width: number): Area => ({
    left,
    top,
    right: left + width,
    bottom: top + LABEL_HEIGHT,
});
