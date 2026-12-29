// 表示与多模态：同一处生出的几重花瓣，从画面一角展开，里外两种颜色叠在一起。

import { below, circle, petal, wholeSheet } from "../shapes";
import type { Composition, Point, Scene, Sheet } from "../scene";

/** 往里一圈，花瓣短到外圈的几成 */
const SHRINK = 0.72;

export function bloom(scene: Scene): Composition {
    const { w, h, open, levels, coarse, dice } = scene;
    const roomy = open > h * 0.86;
    const side = dice.pick([-1, 1]);
    // 花心总在画外或文字区后面，只看见展开的那一面
    const focus: Point = [
        w * (0.5 + side * dice.between(0.24, 0.42)),
        (roomy ? h : open) * dice.between(1.02, 1.1),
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
    const sheets: Sheet[] = [{ solid: [wholeSheet(scene)], depth: 0 }];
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
        solid: [...ring(rings), ...(roomy ? [] : [below(() => open, scene)])],
        depth: 1,
    });
    return { sheets, focus };
}
