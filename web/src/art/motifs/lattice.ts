// 注意力：一整面菱格，每一格按离焦点的远近往下剪不同的深度，焦点那格最深。

import { polygon, wholeSheet } from "../shapes";
import type { Composition, Point, Scene, Sheet } from "../scene";

const diamond = ([x, y]: Point, r: number) =>
    polygon([
        [x, y - r],
        [x + r, y],
        [x, y + r],
        [x - r, y],
    ]);

export function lattice(scene: Scene): Composition {
    const { w, open, levels, coarse, dice } = scene;
    /** 菱形的半对角线，也是相邻两格的间距 */
    const pitch = (coarse ? 27 : 14) * dice.between(0.92, 1.1);
    const bar = pitch * 0.12;
    const focus: Point = [
        w * dice.between(0.3, 0.7),
        open * dice.between(0.36, 0.56),
    ];
    const reach = Math.max(w, open) * 0.5;
    const columns = Math.ceil(w / pitch) + 2;
    const rows = Math.ceil(open / pitch) + 1;
    const cells: { at: Point; deep: number }[] = [];
    const near = (i: number, j: number): Point => [
        focus[0] + i * pitch,
        focus[1] + j * pitch,
    ];
    for (let j = -rows; j <= rows; j++)
        for (let i = -columns; i <= columns; i++) {
            const luck = dice();
            if ((i + j) % 2) continue;
            const at = near(i, j);
            if (at[1] + pitch * 0.96 > open || at[1] < -pitch) continue;
            const far = Math.hypot(at[0] - focus[0], at[1] - focus[1]) / reach;
            // 注意力不是平滑的一团：远处偶尔也有一格很深
            const weight = Math.exp(-far * far * 1.7) + (luck > 0.86 ? 0.4 : 0);
            const deep = Math.round(
                Math.min(1, weight * (0.72 + 0.4 * luck)) * (levels - 1),
            );
            cells.push({ at, deep: i || j ? Math.max(1, deep) : levels - 1 });
        }
    const step = (pitch - bar) / (levels + 0.4);
    const sheets: Sheet[] = [{ solid: [wholeSheet(scene)], depth: 0 }];
    // 点睛色垫在半深处，焦点那格因此露出一大块颜色
    const patch = Math.max(1, Math.floor(levels / 2) - 1);
    for (let k = 1; k < levels; k++) {
        if (k === patch)
            sheets.push({
                solid: [diamond(focus, pitch)],
                depth: 0.3,
                accent: true,
                rise: 0.3,
                rests: true,
            });
        const passed = levels - k;
        sheets.push({
            solid: [wholeSheet(scene)],
            cut: cells
                .filter(({ deep }) => deep >= passed)
                .map(({ at }) =>
                    diamond(at, pitch - bar - (passed - 1) * step),
                ),
            depth: k / (levels - 1),
        });
    }
    return { sheets, focus };
}
