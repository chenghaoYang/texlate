// 通用：按向日葵籽的排法剪出一圈圈叶子，沿中线折起一半，露出底下的颜色。

import { halfLeaf, wholeSheet } from "../shapes";
import type { Composition, Point, Scene, Sheet } from "../scene";

const GOLDEN = Math.PI * (3 - Math.sqrt(5));
/** 间距随半径增长的快慢；0.5 时处处等距 */
const GROW = 0.58;

export function field(scene: Scene): Composition {
    const { w, h, open, coarse, dice } = scene;
    const roomy = open > h * 0.86;
    const focus: Point = [
        w * dice.between(0.28, 0.72),
        (roomy ? h : open) * dice.between(0.4, 0.6),
    ];
    const side = dice.pick([1, -1]);
    const twist = dice.between(0.7, 0.95);
    const start = dice.between(0, Math.PI * 2);
    const seedling = coarse ? 12 : 4.9;
    const halo = Math.min(w, open) * dice.between(0.3, 0.4);
    const leaves: { at: Point; angle: number; length: number; lit: boolean }[] =
        [];
    for (let n = 1; ; n++) {
        const r = seedling * Math.pow(n, GROW);
        if (r > Math.hypot(w, open)) break;
        const angle = start + n * GOLDEN * side;
        const at: Point = [
            focus[0] + Math.cos(angle) * r,
            focus[1] + Math.sin(angle) * r,
        ];
        // 间距由密度决定，叶子按间距缩放就不会彼此剪断
        const gap = r * Math.sqrt((2 * Math.PI * GROW) / n);
        const room = roomy ? 1 : Math.min(1, (open - at[1]) / (gap * 0.8));
        if (room < 0.35 || at[0] < -gap || at[0] > w + gap || at[1] < -gap)
            continue;
        leaves.push({
            at,
            angle: angle + side * twist,
            length: gap * 0.94 * room,
            lit: r < halo,
        });
    }
    const slits = leaves
        .map(({ at, angle, length }) =>
            halfLeaf(at, length, length * 0.27, angle, 1),
        )
        .join("");
    const folded = (lit: boolean) =>
        leaves
            .filter((one) => one.lit === lit)
            .map(({ at, angle, length }) =>
                halfLeaf(at, length, length * 0.25, angle, -1),
            )
            .join("");
    const sheets: Sheet[] = [{ solid: [wholeSheet(scene)], depth: 0 }];
    sheets.push(
        { solid: [wholeSheet(scene)], cut: [slits], depth: 1 },
        { solid: [folded(false)], depth: 0.8, rise: 0.8, rests: true },
        {
            solid: [folded(true)],
            depth: 0.5,
            accent: true,
            rise: 0.8,
            rests: true,
        },
    );
    return { sheets, focus };
}
