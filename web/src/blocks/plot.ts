// 图的公共计算：文字宽度估计、标签避让、条的长短、键盘走点。不依赖 DOM。

import { titleWords } from "../text/typeset";

/** 各类字符占几个字宽，按系统字体 12px 量的，取每一类里偏宽的 */
const WIDTHS: [RegExp, number][] = [
    [
        /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}，。、：；！？（）「」《》]/u,
        1,
    ],
    [/[mMW@%…→]/, 0.93],
    [/[ilIj.,:;'|!·\s]/, 0.31],
    [/[ftr()[\]{}]/, 0.4],
    [/[-*"“”°]/, 0.48],
    [/[A-Zw&]/, 0.74],
    [/[\d+=×−–<>~]/, 0.64],
];

/** 估计一行字占的宽度，略偏宽；用来给坐标轴和线尾的名字留位置。半粗的字按大一号估 */
export function textWidth(text: string, size: number): number {
    let em = 0;
    for (const char of text)
        em += WIDTHS.find(([kind]) => kind.test(char))?.[1] ?? 0.6;
    return Math.ceil(em * size);
}

/** 一段话按词折行时占几行；一个词比一行还长时照样占满几行 */
export function linesIn(text: string, room: number, size: number): number {
    let lines = 1;
    let used = 0;
    for (const word of titleWords(text).flatMap(
        (part) => part.match(/\s*[^\s\u200b]+/gu) ?? [],
    )) {
        const wide = textWidth(word, size);
        if (used && used + wide > room) {
            lines++;
            used = 0;
        }
        lines += Math.max(0, Math.ceil(wide / room) - 1);
        used += wide > room ? wide % room : wide;
    }
    return lines;
}

/**
 * 把挤在一起的标签上下推开，保持原来的先后，整体留在 [min, max] 之内。
 * places 是各自中线想在的位置，sizes 是各自的高度；挤在一处的几个各让一点，不全推给最后一个。
 */
export function spread(
    places: readonly number[],
    sizes: readonly number[],
    min: number,
    max: number,
): number[] {
    const order = [...places.keys()].sort((a, b) => places[a] - places[b]);
    let total = 0;
    const offsets = order.map((i) => {
        total += sizes[i];
        return total - sizes[i] / 2;
    });
    // 减去前面各项占的高度后，只要不倒序就不重叠；倒序的几项并成一组，取平均
    const groups: { sum: number; count: number }[] = [];
    order.forEach((i, k) => {
        let group = { sum: places[i] - offsets[k], count: 1 };
        for (
            let last = groups.at(-1);
            last && last.sum / last.count > group.sum / group.count;
            last = groups.at(-1)
        ) {
            groups.pop();
            group = {
                sum: last.sum + group.sum,
                count: last.count + group.count,
            };
        }
        groups.push(group);
    });
    const out = [...places];
    let k = 0;
    for (const { sum, count } of groups)
        for (let n = 0; n < count; n++, k++)
            out[order[k]] =
                Math.max(min, Math.min(max - total, sum / count)) + offsets[k];
    return out;
}

/** 一根条：占满刻度的几分之几（负数朝左），条末要写的字有多宽 */
interface Extent {
    size: number;
    room: number;
}

/** 只留可能把别人挤窄的：条更短、字也更窄的不会先碰到边 */
const tightest = (bars: Extent[]) =>
    bars.filter(
        (a, i) =>
            !bars.some(
                (b, k) =>
                    b.size >= a.size &&
                    b.room >= a.room &&
                    (b.size > a.size || b.room > a.room || k < i),
            ),
    );

export interface BarScale {
    /** 满刻度的长度，CSS 写法 */
    unit: string;
    /** 零点离左边多远，CSS 写法 */
    zero: string;
    /** 容器这么宽时满刻度有多长，单位是像素 */
    reach(width: number): number;
}

/**
 * 满刻度画多长、零点放在哪，写成跟着容器变的 CSS 长度。
 * 每根条加上它自己末尾的字刚好放得下，不为最长的那个数给所有条都留空。
 */
export function barScale(bars: Extent[]): BarScale {
    const right = tightest(bars.filter((bar) => bar.size >= 0));
    const left = tightest(
        bars
            .filter((bar) => bar.size < 0)
            .map((bar) => ({ ...bar, size: -bar.size })),
    );
    const none = [{ size: 0, room: 0 }];
    const limits = tightest(
        (left.length ? left : none).flatMap((a) =>
            (right.length ? right : none).map((b) => ({
                size: +(a.size + b.size || 1).toFixed(4),
                room: a.room + b.room,
            })),
        ),
    );
    const pick = (name: "min" | "max", items: string[]) =>
        `${items.length > 1 ? name : "calc"}(${items.join(", ")})`;
    return {
        unit: pick(
            "min",
            limits.map(({ size, room }) => `(100% - ${room}px) / ${size}`),
        ),
        zero: left.length
            ? pick(
                  "max",
                  left.map(
                      ({ size, room }) =>
                          `var(--unit) * ${+size.toFixed(4)} + ${room}px`,
                  ),
              )
            : "0px",
        reach: (width) =>
            Math.min(...limits.map(({ size, room }) => (width - room) / size)),
    };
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
 * 依次给每个点的名字找一侧空位，上下两侧还可以左右错开半个名字。都会压到别的点或名字时留空。
 * soft 是线和角落里的小字：must 说一定要写的点避不开也写，其余的留空，免得像是在线上的一点。
 */
export function placeLabels(
    spots: readonly Spot[],
    order: readonly number[],
    bounds: Area,
    soft: readonly Area[] = [],
    must: (i: number) => boolean = () => true,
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
        ];
        for (const shift of [0, -1, 1]) {
            const middle = x + shift * Math.max(0, width / 2 - r);
            const from = middle - width / 2;
            tries.push(
                ["top", middle, y - off, box(from, y - off - half * 2, width)],
                ["bottom", middle, y + off, box(from, y + off, width)],
            );
        }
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
        const spot = clear ?? (must(i) ? free[0] : undefined);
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
