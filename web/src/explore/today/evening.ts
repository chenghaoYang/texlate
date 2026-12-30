// 一期的结尾画的是傍晚：看过几成，太阳就落下几成；都看完了就是夜里。
// 明天想多看什么，选一样就亮一颗星。

import type { Dice } from "../../art/random";
import type { Design, Point, Scene, Sheet } from "../../art/scene";
import { below, circle, star, wholeSheet } from "../../art/shapes";

/** 右边这么宽的一段是天，左边留给文字 */
const SKY = 0.36;
/** 太阳和月亮在这一段天的几成处 */
const LAMP = 0.64;
/** 天有这么宽时日月画到最大，再窄就跟着收小 */
const ROOMY = 125;

/** 每颗星在天上哪里：横竖各占几成，再是大小与歪多少。都让开了日月 */
const STARS: readonly (readonly [
    across: number,
    down: number,
    r: number,
    turn: number,
])[] = [
    [0.17, 0.27, 5.6, -0.2],
    [0.28, 0.66, 6.4, 0.16],
    [0.91, 0.16, 4.8, 0.3],
    [0.91, 0.82, 5.4, -0.12],
    [0.04, 0.72, 4.4, 0.24],
    [0.37, 0.11, 3.9, 0.1],
];
/** 最多几颗 */
export const MOST = STARS.length;

const across = (share: number): number => 1 - SKY + share * SKY;
/** 第几颗星在卡片的哪里，占宽高的比例 */
export const starAt = (
    i: number,
    horizon: number,
): { x: number; y: number } => ({
    x: across(STARS[i][0]),
    y: STARS[i][1] * horizon,
});

/** 一道远山：一条长波带着两条短波 */
function ridge(
    scene: Scene,
    dice: Dice,
    {
        base,
        size,
        length,
        depth,
    }: Record<"base" | "size" | "length" | "depth", number>,
): Sheet {
    const waves = [
        [length, 1],
        [length * 0.41, 0.34],
        [length * 0.17, 0.12],
    ].map(([span, weight]) => ({
        k: (Math.PI * 2) / (span * dice.between(0.9, 1.15)),
        weight: weight * size,
        phase: dice.between(0, Math.PI * 2),
    }));
    const curve = (x: number) =>
        waves.reduce(
            (sum, { k, weight, phase }) =>
                sum + weight * Math.sin(k * x + phase),
            base,
        );
    return { solid: [below(curve, scene)], depth, rise: 0.9 };
}

/** horizon 是山从画幅高度的几成处开始，山以上是天；depths 从远到近 */
function range(
    scene: Scene,
    horizon: number,
    depths: readonly number[],
): Sheet[] {
    const { h, dice } = scene;
    const land = h * (1 - horizon);
    return depths.map((depth, i) =>
        ridge(scene, dice, {
            base: h * horizon + land * (0.24 + i * 0.25),
            size: land * (0.17 - i * 0.03),
            length: 96 - i * 17,
            depth,
        }),
    );
}

/** 亮着的几颗星。grow 是比原来大几倍 */
const starry = (
    { w, h }: Scene,
    horizon: number,
    lit: readonly number[],
    grow = 1,
): string[] =>
    lit.map((i) => {
        const { x, y } = starAt(i, horizon);
        const [, , r, turn] = STARS[i];
        // 星星本来就小，收得比日月少
        return star([x * w, y * h], r * grow * Math.sqrt(fit(w)), turn);
    });

/** 天窄的时候都画小一点 */
const fit = (w: number): number =>
    Math.max(0.55, Math.min(1, (w * SKY) / ROOMY));

/** 日月的位置，和它们该画多大 */
const lamp = (
    { w, h }: Scene,
    height: number,
): { at: Point; size: number } => ({
    at: [across(LAMP) * w, height * h],
    size: fit(w),
});

/** 白天到傍晚：sunk 从 0 到 1，太阳从天上落到山后。星星是天上剪出的洞 */
export const dusk =
    (horizon: number, sunk: number, lit: readonly number[]): Design =>
    (scene) => {
        const sun = lamp(scene, horizon * (0.3 + sunk * 0.72));
        return {
            sheets: [
                { solid: [wholeSheet(scene)], depth: 0, accent: true },
                {
                    solid: [wholeSheet(scene)],
                    cut: starry(scene, horizon, lit),
                    depth: 0.94,
                    rise: 0.7,
                },
                {
                    solid: [circle(...sun.at, 24 * sun.size)],
                    depth: 0.84,
                    rise: 0.4,
                },
                {
                    solid: [circle(...sun.at, 13.5 * sun.size)],
                    depth: 0.5,
                    accent: true,
                },
                ...range(scene, horizon, [0.76, 0.56, 0.36]),
            ],
            focus: sun.at,
        };
    };

/** 亮黄的纸，月亮和星星透出来的都是它 */
const GLOW = { depth: 0.02, hue: 85 };

/** 夜里：月亮是一层层剪开的天，露出最里面那张亮黄的纸 */
export const night =
    (horizon: number, lit: readonly number[]): Design =>
    (scene) => {
        const moon = lamp(scene, horizon * 0.42);
        const [x, y] = moon.at;
        const sky = (
            halo: number,
            depth: number,
            cut: string[] = [],
        ): Sheet => ({
            solid: [wholeSheet(scene)],
            cut: [circle(x, y, halo * moon.size), ...cut],
            depth,
            rise: 0.6,
        });
        const shade = circle(
            x + 5 * moon.size,
            y - 3.4 * moon.size,
            11.4 * moon.size,
        );
        return {
            sheets: [
                { solid: [wholeSheet(scene)], ...GLOW },
                // 挡住一边，露出来的就是月牙
                { solid: [shade], depth: 0.5, rise: 0.4 },
                sky(12.5, 0.5),
                sky(21, 0.61),
                // 星星小，剪深了会被影子填满：只剪最前一张，底下另垫亮的
                {
                    solid: starry(scene, horizon, lit, 1.5),
                    ...GLOW,
                    rise: 0.1,
                    rests: true,
                },
                { ...sky(32, 0.72, starry(scene, horizon, lit)), rise: 0.35 },
                ...range(scene, horizon, [0.84, 0.93, 1]),
            ],
            focus: moon.at,
        };
    };
