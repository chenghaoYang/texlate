// 高效推理：同一道坡用台阶去近似，越往里台阶越细，像一口阶梯井。

import { polygon, wholeSheet } from "../shapes";
import { BLEED } from "../scene";
import type { Composition, Point, Scene, Sheet } from "../scene";

export function strata(scene: Scene): Composition {
    const { w, h, open, levels, coarse, dice } = scene;
    const roomy = open > h * 0.86;
    const floor = roomy ? h * dice.between(0.84, 0.94) : open;
    const centre = w * dice.between(0.38, 0.62);
    /** 每下降一格往里收多少：画幅越宽台阶越平缓，左右不一样陡 */
    const spread = Math.min(1.25, (w * 0.5) / floor);
    const slope = [0, 0].map(() => spread * dice.between(0.78, 1.15));
    const well = coarse ? 9 : 4.5;
    const tread = coarse ? 20 : 12;
    /** 第 k 层的开口：两侧台阶一路往下，在底部收成窄窄一格；margin 让四周都收窄一点 */
    const opening = (k: number, margin = 0): string => {
        const u = (k - 1) / (levels - 2);
        const bottom = floor * (0.5 + 0.5 * u);
        const half = well * (0.9 + 0.9 * u) - margin * 0.5;
        const rise = tread * (0.5 + 0.5 * u);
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
