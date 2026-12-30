// 今日大卡的剪法。封面故事用论文主题的八种图案，其余几种版式各有自己的一叠纸：
// 两色对开、一道空隙、镂空的数字、掀起一角的色纸、摆书的拱窗、挂论文的线。

import { matchOf, paperPalette, type Scheme } from "../../art/paper";
import type { Dice } from "../../art/random";
import {
    BLEED,
    type Design,
    type Letters,
    type Point,
    type Scene,
    type Sheet,
} from "../../art/scene";
import {
    below,
    channel,
    circle,
    leftOf,
    over,
    polygon,
    rect,
    rightOf,
    wholeSheet,
} from "../../art/shapes";
import { APART, treadAt, type Flight, type Ground } from "./stairs";

/** 长短三条波，后一个数是起伏的大小 */
const WAVES = [
    [46, 1],
    [21, 0.42],
    [9.5, 0.16],
];
/** 一道剪口的起伏：长短三条波叠在一起 */
function ripple(dice: Dice, size: number): (t: number) => number {
    const waves = WAVES.map(([length, weight]) => ({
        k: (Math.PI * 2) / (length * dice.between(0.85, 1.2)),
        weight,
        phase: dice.between(0, Math.PI * 2),
    }));
    return (t) =>
        waves.reduce(
            (sum, { k, weight, phase }) =>
                sum + size * weight * Math.sin(k * t + phase),
            0,
        );
}

/** 两块纸之间露出一道空隙，一级级往下沉。from、to 是空隙上下缘占画幅高度的比例 */
export const chasm =
    (from: number, to: number): Design =>
    (scene) => {
        const { w, h, levels, dice } = scene;
        const steps = levels - 1;
        const tread = Math.min(2.3, h * 0.02);
        // 上下缘是同一道剪口，看得出原本是一整张
        const cut = ripple(dice, 2.4);
        const sheets: Sheet[] = [{ solid: [wholeSheet(scene)], depth: 0 }];
        for (let k = 1; k <= steps; k++) {
            const inset = (steps - k) * tread;
            const own = ripple(dice, k === steps ? 0 : 0.45);
            sheets.push({
                solid: [
                    over((x) => h * from + cut(x) + own(x) + inset, scene),
                    below((x) => h * to + cut(x + 3) - own(x) - inset, scene),
                ],
                depth: k / steps,
                rise: k === steps ? 1.3 : 0.8,
            });
        }
        return { sheets, focus: [w * 0.5, (h * (from + to)) / 2] };
    };

/** 另一半用的浅纸，印深色字 */
export const PALE = 0.9;

/** 口子每一层比中线宽出多少 */
const TEAR = [0.9, 2.5, 4.2];
const waver = (upright: boolean) => (upright ? 2.2 : 1.6);
/** 口子的边最远离中线多少，画幅短边的百分之几。文字排在它外面 */
export const seamReach = (upright: boolean): number =>
    Math.max(...TEAR) +
    waver(upright) * WAVES.reduce((sum, [, weight]) => sum + weight, 0);

/** 两张纸一深一浅对开，中间撕开一道口子，一层层露到底下的点睛色。
    upright 为左右对开，否则上下；at 是口子的位置 */
export const seam =
    (partner: number, upright: boolean, at = 0.5): Design =>
    (scene) => {
        const { w, h, dice } = scene;
        const cut = ripple(dice, waver(upright));
        const middle = (upright ? w : h) * at;
        const [near, far] = upright ? [leftOf, rightOf] : [over, below];
        const sheets: Sheet[] = [
            { solid: [wholeSheet(scene)], depth: 0, accent: true },
        ];
        // 越靠上的一层口子越宽，两边各自往中间色过渡
        for (const [i, gap] of TEAR.entries()) {
            const front = i === 2;
            const own = ripple(dice, front ? 0 : 0.35);
            sheets.push(
                {
                    solid: [near((t) => middle + cut(t) + own(t) - gap, scene)],
                    depth: 0.62 - i * 0.22,
                    block: front,
                    rise: front ? 1.1 : 0.6,
                },
                {
                    solid: [far((t) => middle + cut(t) - own(t) + gap, scene)],
                    depth: front ? PALE : 0.42 + i * 0.22,
                    hue: partner,
                    rise: front ? 1.1 : 0.6,
                    rests: true,
                },
            );
        }
        return { sheets, focus: [w * 0.5, h * 0.4] };
    };

/** 一段镂空的字：数字剪成一口深井，单位只剪一层，底下垫着 patch 这一块颜色 */
export interface Numeral {
    digits: Letters["runs"];
    unit: Letters["runs"];
    patch: string[];
}

/** 数字的位置由卡片按字宽算好，单位是画幅。单位的笔画细，剪深了会被台阶和影子填满，
    所以只剪透最前一张纸，底下垫一整块颜色。夜里前面的纸暗、里面的亮，剪口一进去就要亮起来，
    远看才认得清 */
export const numeral =
    ({ digits, unit, patch }: Numeral, focus: Point, scheme: Scheme): Design =>
    (scene) => {
        const steps = scene.levels - 1;
        const night = scheme === "dark";
        // 笔画粗细约为字号的四分之一，几级台阶加起来不能把它填满
        const tread = 0.078 / steps;
        const sheets: Sheet[] = [
            { solid: [wholeSheet(scene)], depth: 0.18, accent: true },
        ];
        for (let k = 1; k < steps; k++)
            sheets.push({
                solid: [wholeSheet(scene)],
                letters: { runs: digits, inset: (steps - k) * tread },
                depth: (k / steps) ** (night ? 3.4 : 1),
                rise: night ? 0.4 : 0.6,
            });
        sheets.push(
            {
                solid: patch,
                depth: night ? 0.08 : 0.3,
                rise: 0.2,
                rests: true,
            },
            {
                solid: [wholeSheet(scene)],
                letters: { runs: [...digits, ...unit], inset: 0 },
                depth: 1,
                rise: night ? 0.4 : 0.6,
            },
        );
        return { sheets, focus };
    };

/** 开口往上往下多剪出的一截，藏在最前一层纸后面 */
const LID = 3;

/** 一排台阶。每级是最前一层纸上的一个开口，顶边就是它的数值；往里的纸只从左右两侧收，上下都缩在
    最前一层后面，每级因此只看得见一个高度。标题说的那级和数字一样剪到最底下的点睛色，别的停在半路 */
export const staircase =
    (
        { stairs, rail }: Flight,
        lay: (scene: Scene) => { ground: Ground; numeral?: Numeral },
        scheme: Scheme,
    ): Design =>
    (scene) => {
        const { levels, hue } = scene;
        const { ground, numeral } = lay(scene);
        const steps = levels - 1;
        const night = scheme === "dark";
        const tall = ground.base - ground.top;
        const wide = treadAt(ground, stairs.length, 0).w;
        const tread = Math.min(1.5, (wide * 0.36) / steps);
        const shallow = Math.floor(steps / 2) - 1;
        const { digits, unit, patch } = numeral ?? {
            digits: [],
            unit: [],
            patch: [],
        };
        const openings = (inset: number, lid: number, only?: "lead") =>
            stairs.flatMap(({ share, lead }, i) => {
                if (!share || (only && !lead)) return [];
                const { x } = treadAt(ground, stairs.length, i);
                const up = share * tall + lid;
                return rect(
                    x + inset,
                    ground.base - up,
                    wide - inset * 2,
                    up + lid,
                );
            });
        const sheets: Sheet[] = [
            { solid: [wholeSheet(scene)], depth: 0.18, accent: true },
        ];
        for (let k = 1; k < steps; k++)
            sheets.push({
                solid: [wholeSheet(scene)],
                cut: openings(
                    (steps - k) * tread,
                    LID,
                    k > shallow ? undefined : "lead",
                ),
                letters: { runs: digits, inset: ((steps - k) * 0.078) / steps },
                depth: (k / steps) ** (night ? 3.4 : 1),
                rise: night ? 0.4 : 0.6,
            });
        if (patch.length)
            sheets.push({
                solid: patch,
                depth: night ? 0.08 : 0.3,
                rise: 0.2,
                rests: true,
            });
        sheets.push({
            solid: [wholeSheet(scene)],
            cut: openings(0, 0),
            letters: { runs: [...digits, ...unit], inset: 0 },
            depth: 1,
            rise: night ? 0.4 : 0.6,
        });
        /** 一截对照线管到相邻两级的正中，两头和台阶平齐 */
        const reach = (i: number) =>
            Math.min(
                ground.right,
                Math.max(
                    ground.left,
                    ground.left + (i * (1 + APART) - APART / 2) * wide,
                ),
            );
        if (rail)
            sheets.push({
                solid: rail.shares.map((share, i) =>
                    rect(
                        reach(i),
                        ground.base - share * tall - RAIL / 2,
                        reach(i + 1) - reach(i),
                        RAIL,
                    ),
                ),
                depth: RAIL_DEPTH[scheme],
                hue: matchOf(hue).third,
                rise: 0.25,
                rests: true,
            });
        const main = stairs.findIndex(({ lead }) => lead);
        const { x } = treadAt(ground, stairs.length, Math.max(0, main));
        return {
            sheets,
            focus: [x + wide / 2, ground.base - tall / 2],
        };
    };
/** 对照线的粗细，和它在整叠纸里的深浅 */
const RAIL = 0.75;
const RAIL_DEPTH: Record<Scheme, number> = { light: 0.32, dark: 0.1 };

/** 对照线的颜色，图例里用 */
export const railInk = (hue: number, scheme: Scheme): string =>
    paperPalette(matchOf(hue).third, scheme).sheet(RAIL_DEPTH[scheme]);

/** 整面色纸掀起右下角，露出下面几张 */
export const peel =
    (width: number, height: number): Design =>
    (scene) => {
        const { w, h, levels, dice } = scene;
        const steps = levels - 2;
        const lift = dice.between(0.94, 1.08);
        /** 折痕从底边的 a 到右边的 b，往外鼓一点 */
        const fold = (grow: number) => {
            const a: Point = [w - width * lift - grow, h];
            const b: Point = [w, h - (height / lift + grow)];
            const bulge: Point = [
                (a[0] + b[0]) / 2 + 3.2,
                (a[1] + b[1]) / 2 + 3.2,
            ];
            return { a, b, bulge };
        };
        const at = ([x, y]: Point) => `${x.toFixed(2)} ${y.toFixed(2)}`;
        const corner = (grow: number) => {
            const { a, b, bulge } = fold(grow);
            const far = `${w + BLEED} ${h + BLEED}`;
            return (
                `M${at([a[0], h + BLEED])}L${at(a)}Q${at(bulge)} ${at(b)}` +
                `L${at([w + BLEED, b[1]])}L${far}Z`
            );
        };
        const sheets: Sheet[] = [{ solid: [wholeSheet(scene)], depth: 0 }];
        for (let k = 1; k <= steps; k++)
            sheets.push({
                solid: [wholeSheet(scene)],
                cut: [corner(-(steps + 1 - k) * 4.4)],
                depth: k / (steps + 0.6),
                accent: k === 2,
                rise: 0.7,
            });
        sheets.push({
            solid: [wholeSheet(scene)],
            cut: [corner(0)],
            depth: 1,
            block: true,
            rise: 1.1,
        });
        // 掀起来的那一片：纸角沿折痕翻过来，露出浅色的背面
        const { a, b, bulge } = fold(0);
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const t = ((w - a[0]) * dx + (h - a[1]) * dy) / (dx * dx + dy * dy);
        const foot: Point = [a[0] + dx * t, a[1] + dy * t];
        const tip: Point = [w + (foot[0] - w) * 1.86, h + (foot[1] - h) * 1.86];
        const toward = (p: Point, by: number): Point => [
            p[0] + (tip[0] - p[0]) * 0.55 + by,
            p[1] + (tip[1] - p[1]) * 0.55 + by,
        ];
        sheets.push({
            solid: [
                `M${at(a)}Q${at(bulge)} ${at(b)}` +
                    `Q${at(toward(b, 2))} ${at(tip)}Q${at(toward(a, 2))} ${at(a)}Z`,
            ],
            depth: 0.92,
            rise: 1.6,
        });
        return { sheets, focus: [w * 0.86, h * 0.88] };
    };

/** 拱窗：一层层退进去的门洞，前缘是摆书的台面。top、base 是窗顶与台面占高度的比例，
    at 是窗的中线占宽度的比例 */
export const alcove =
    (top: number, base: number, at = 0.5): Design =>
    (scene) => {
        const { w, h, levels } = scene;
        const steps = levels - 1;
        const tread = 2.5;
        // 不越过右边，左边留给文字
        const half = Math.min(
            w * Math.min(0.37, 1 - at),
            h * (base - top) * 0.62,
        );
        // 画面再高，门洞也不拉成一条缝
        const crown = Math.max(h * top, h * base - half * 3.1);
        const arch = (inset: number): string => {
            const r = half - inset;
            const x = w * at;
            const y = crown + half + inset * 0.1;
            const floor = h * base - inset * 0.62;
            return (
                `M${x - r} ${floor}L${x - r} ${y}` +
                `A${r} ${r} 0 0 1 ${x + r} ${y}L${x + r} ${floor}Z`
            );
        };
        const sheets: Sheet[] = [{ solid: [wholeSheet(scene)], depth: 0 }];
        for (let k = 1; k <= steps; k++)
            sheets.push({
                solid: [wholeSheet(scene)],
                cut: [arch((steps - k) * tread)],
                depth: k / steps,
                accent: k === 1,
                rise: k === steps ? 1.2 : 0.8,
            });
        return { sheets, focus: [w * at, crown + half] };
    };

/** 挂论文的线在横向 u 处垂到画面高度的几成 */
export const lineAt = (u: number, from: number, sag: number): number =>
    from + sag * 4 * u * (1 - u);

/** 一张整纸前面拉一根线，两头伸出画外 */
export const washline =
    (from: number, sag: number): Design =>
    (scene) => {
        const { w, h, levels, dice } = scene;
        const line: Point[] = [];
        for (let x = -BLEED; x <= w + BLEED; x += w / 24)
            line.push([x, h * lineAt(x / w, from, sag)]);
        const sheets: Sheet[] = [{ solid: [wholeSheet(scene)], depth: 1 }];
        sheets.push(...hills(scene, dice, levels));
        sheets.push({
            solid: [channel(line, 0.62)],
            depth: 0.3,
            rise: 1.5,
        });
        return { sheets, focus: [w / 2, h * from] };
    };

/** 画面底部几道矮矮的山，只比底色深一点 */
function hills(scene: Scene, dice: Dice, levels: number): Sheet[] {
    const { h } = scene;
    const count = Math.min(3, levels - 3);
    return Array.from({ length: count }, (_, i) => {
        const curve = ripple(dice, 2.2);
        const base = h * (0.89 + i * 0.045);
        return {
            solid: [below((x) => base + curve(x), scene)],
            depth: 0.9 - i * 0.09,
            rise: 0.7,
        };
    });
}

/** 几页稿子插在纸袋里：一行行字是剪出来的缝，露出底下的颜色；文字印在纸袋前片上 */
export const manuscript: Design = (scene) => {
    const { w, h, open, dice } = scene;
    const page = { w: Math.min(74, w * 0.6), top: open < h ? 9 : 13 };
    const x = (w - page.w) / 2 + dice.between(-3, 3);
    const slits: string[] = [];
    let left = 0;
    for (let y = page.top + 11; y < open + BLEED; y += 7.2) {
        // 每段第一行是小标题，短而粗；末行随机收短
        if (!left) {
            left = dice.whole(3, 4);
            slits.push(bar(x + 7, y, page.w * 0.36, 3));
            continue;
        }
        const last = --left === 0;
        const length =
            page.w - 14 - (last ? page.w * dice.between(0.2, 0.5) : 0);
        slits.push(bar(x + 7, y, length, 1.7));
        if (last) y += 3.4;
    }
    /** 绕着下沿歪一点的一页 */
    const sheet = (dx: number, dy: number, turn: number) => {
        const cx = x + page.w / 2;
        const foot = open + BLEED * 2;
        return polygon(
            [
                [x, page.top],
                [x + page.w, page.top],
                [x + page.w, foot],
                [x, foot],
            ].map(([px, py]): Point => [
                cx +
                    (px - cx) * Math.cos(turn) -
                    (py - foot) * Math.sin(turn) +
                    dx,
                foot +
                    (px - cx) * Math.sin(turn) +
                    (py - foot) * Math.cos(turn) +
                    dy,
            ]),
        );
    };
    const sheets: Sheet[] = [
        { solid: [wholeSheet(scene)], depth: 0.42 },
        { solid: [sheet(6, 3, 0.09)], depth: 0.6, rise: 0.8 },
        { solid: [sheet(-5, 1, -0.06)], depth: 0.76, rise: 0.8 },
        { solid: slits, depth: 0.4, accent: true, rise: 0.1 },
        { solid: [sheet(0, 0, 0)], cut: slits, depth: 0.94, rise: 1 },
    ];
    if (open < h)
        sheets.push({
            solid: [below(() => open, scene)],
            // 袋口剪一个半圆，方便把稿子抽出来
            cut: [circle(w / 2, open, 7)],
            depth: 1,
            rise: 1.4,
        });
    return { sheets, focus: [w / 2, open * 0.6] };
};

/** 圆头的一条缝 */
function bar(x: number, y: number, length: number, thick: number): string {
    const r = thick / 2;
    return (
        `M${x + r} ${y - r}h${length - thick}a${r} ${r} 0 0 1 0 ${thick}` +
        `h${thick - length}a${r} ${r} 0 0 1 0 ${-thick}Z`
    );
}
