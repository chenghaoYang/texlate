// 高效推理：同一道坡用台阶去近似，越往里台阶越细，像一口阶梯井。

import { polygon, wholeSheet } from "../shapes";
import { BLEED } from "../scene";
import type { Composition, Point, Scene, Sheet } from "../scene";

export function strata(scene: Scene): Composition {
    const { w, h, open, levels, coarse, dice } = scene;
    const roomy = open > h * 0.86;
    const floor = roomy ? h * dice.between(0.8, 0.9) : open;
    const centre = w * dice.between(0.36, 0.64);
    /** 井壁每下降一格往里收多少，左右不一样陡 */
    const slope = [dice.between(0.3, 0.62), dice.between(0.3, 0.62)];
    const well = Math.min(w, open) * dice.between(0.05, 0.08);
    const mouth = w * (roomy ? 0.3 : 0.32);
    const tread = coarse ? 20 : 13;
    /** 第 k 层的开口；margin 让它四周都收窄一点 */
    const opening = (k: number, margin = 0): string => {
        const u = (k - 1) / (levels - 2);
        const bottom = floor * (0.52 + 0.48 * u);
        const half = well + (mouth - well) * u - margin;
        const rise = tread * (0.45 + 0.55 * u);
        const flank = (sign: 1 | -1): Point[] => {
            const points: Point[] = [];
            const lean = slope[sign === 1 ? 1 : 0];
            for (let y = bottom, s = 0; y > -BLEED; y -= rise, s++) {
                const x = centre + sign * (half + s * rise * lean);
                points.push([x, y - margin], [x, y - rise - margin]);
            }
            return points;
        };
        return polygon([...flank(-1), ...flank(1).reverse()]);
    };
    const sheets: Sheet[] = [{ solid: [wholeSheet(scene)], depth: 0 }];
    // 其中一级台阶镶一道边，像被取中的那个量化档
    const hot = Math.max(1, dice.whole(2, levels - 2));
    for (let k = 1; k < levels; k++) {
        if (k === hot)
            sheets.push({
                solid: [wholeSheet(scene)],
                cut: [opening(k, coarse ? 6 : 2.4)],
                depth: 0.5,
                accent: true,
                rise: 0.8,
            });
        sheets.push({
            solid: [wholeSheet(scene)],
            cut: [opening(k)],
            depth: k / (levels - 1),
            rise: k === hot ? 0.5 : 1,
        });
    }
    return { sheets, focus: [centre, floor * 0.3] };
}
