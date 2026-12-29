// 表示与多模态：几种东西合成一个 —— 一角展开的重瓣、往里旋的花心，或两枚交叠的圆。

import { matchOf } from "../paper";
import type { Composition, Design, Point, Scene, Sheet } from "../scene";
import { below, circle, lens, petal, polygon, wholeSheet } from "../shapes";
import { ground, medal, roomy, sink } from "../stack";

/** 往里一圈，花瓣短到外圈的几成 */
const SHRINK = 0.72;

/** 同一处生出的几重花瓣，从画面一角展开 */
function corner(scene: Scene): Composition {
    const { w, h, open, levels, coarse, dice } = scene;
    const full = roomy(scene);
    const side = dice.pick([-1, 1]);
    // 花心总在画外或文字区后面，只看见展开的那一面
    const focus: Point = [
        w * (0.5 + side * dice.between(0.24, 0.42)),
        (full ? h : open) * dice.between(1.02, 1.1),
    ];
    const reach =
        Math.max(focus[1], Math.hypot(w * 0.62, focus[1] * 0.62)) *
        dice.between(0.98, 1.08);
    const count = 2 * dice.whole(coarse ? 6 : 10, coarse ? 7 : 12);
    const spin = dice.between(0, Math.PI);
    /** 一圈花瓣；half 为 0、1 时只取双数或单数瓣 */
    const ring = (index: number, half?: 0 | 1): string[] => {
        const size = reach * Math.pow(SHRINK, index);
        // 瓣根收得细，补一枚圆片免得花心露出星形的空洞
        const pieces = [circle(focus[0], focus[1], size * 0.34)];
        for (let i = half ?? 0; i < count; i += half === undefined ? 1 : 2)
            pieces.push(
                petal(
                    focus,
                    spin +
                        (index * Math.PI) / count +
                        (i / count) * Math.PI * 2,
                    size * 0.05,
                    size * (half === 0 ? 0.95 : 1),
                    size * Math.sin(Math.PI / count) * 2.3,
                ),
            );
        return pieces;
    };
    const rings = Math.max(1, Math.floor((levels - 1) / 2));
    const sheets: Sheet[] = [ground(scene)];
    for (let index = 0; index < rings; index++)
        // 一圈分两张纸剪，单数瓣压着双数瓣，瓣与瓣之间才有影子
        for (const half of [0, 1] as const)
            sheets.push({
                solid: ring(index, half),
                depth: (index * 2 + half + 1) / (rings * 2 + 0.6),
                accent: index === rings - 1,
                rise: half ? 0.6 : 1,
            });
    // 最里一圈与文字区是同一张纸
    sheets.push({
        solid: [...ring(rings), ...(full ? [] : [below(() => open, scene)])],
        depth: 1,
    });
    return { sheets, focus };
}

/** 一朵往里旋的花：每往下一层，花瓣转过一点、收小一圈 */
function rosette(scene: Scene): Composition {
    const { coarse, dice } = scene;
    const { centre, radius: reach } = medal(scene);
    const count = coarse ? 5 : dice.whole(6, 9);
    const start = dice.between(0, Math.PI * 2);
    const twist = dice.between(0.9, 1.5) * dice.pick([1, -1]);
    const opening = (u: number, margin: number) => {
        const turn = start + ((1 - u) * twist * Math.PI) / count;
        return [
            polygon(
                Array.from({ length: count * 26 }, (_, i): Point => {
                    const angle = (i / (count * 26)) * Math.PI * 2;
                    // 瓣尖圆、瓣与瓣之间收成一道尖口
                    const lobe = Math.abs(Math.cos((angle * count) / 2)) ** 0.7;
                    const r =
                        reach * (0.17 + 0.83 * u) * (0.72 + 0.28 * lobe) -
                        margin;
                    return [
                        centre[0] + Math.cos(angle + turn) * r,
                        centre[1] + Math.sin(angle + turn) * r,
                    ];
                }),
            ),
        ];
    };
    return { sheets: sink(scene, opening), focus: centre };
}

/** 两叠颜色不同的圆片，交叠的地方露出第三种颜色 */
function pair(scene: Scene): Composition {
    const { w, h, open, levels, coarse, dice, hue } = scene;
    const floor = roomy(scene) ? h : open;
    const r = Math.min(w * 0.33, floor * 0.45);
    const apart = r * dice.between(0.92, 1.12);
    const turn = dice.between(-0.42, 0.42) + (floor > w ? Math.PI / 2 : 0);
    const middle: Point = [w / 2, floor * 0.5];
    const centre = (sign: 1 | -1): Point => [
        middle[0] + (Math.cos(turn) * apart * sign) / 2,
        middle[1] + (Math.sin(turn) * apart * sign) / 2,
    ];
    const [a, b] = [centre(-1), centre(1)];
    const rings = coarse ? 2 : Math.min(4, levels - 2);
    const sheets: Sheet[] = [{ solid: [wholeSheet(scene)], depth: 1 }];
    const stack = (at: Point, tint?: number) => {
        for (let k = 0; k < rings; k++)
            sheets.push({
                solid: [circle(...at, r * (1 - (k * 0.86) / rings))],
                depth: 0.72 - (0.5 * k) / Math.max(1, rings - 1),
                hue: tint,
                rise: 0.9,
            });
    };
    stack(a);
    stack(b, matchOf(hue).partner);
    sheets.push({
        solid: [lens(a, b, r)],
        depth: 0.5,
        accent: true,
        rise: 0.8,
    });
    return { sheets, focus: middle };
}

export const bloom: readonly Design[] = [corner, rosette, pair];
