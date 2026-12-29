// 视频与信号：同一列波逐层推进，波幅在焦点处最大，向两侧平息。

import { below, wholeSheet } from "../shapes";
import type { Composition, Scene, Sheet } from "../scene";

export function wave(scene: Scene): Composition {
    const { w, open, levels, coarse, dice } = scene;
    const length = (coarse ? 70 : 52) * dice.between(0.9, 1.15);
    const crest = open * dice.between(0.075, 0.1) + 2;
    const center = w * dice.between(0.32, 0.68);
    const reach = w * 0.42;
    const start = dice.between(0, Math.PI * 2);
    const travel = dice.between(0.75, 1.15) * dice.pick([1, -1]);
    const top = open * dice.between(0.2, 0.25);
    const bottom = open - crest * 0.6;
    const curve = (k: number) => {
        const u = (k - 1) / (levels - 2);
        const base = top + (bottom - top) * Math.pow(u, 0.92);
        const phase = start + k * travel;
        return (x: number) => {
            const swell =
                0.34 + 0.66 * Math.exp(-(((x - center) / reach) ** 2));
            const a = (x / length) * Math.PI * 2 + phase;
            return (
                base -
                crest *
                    swell *
                    (Math.cos(a) + 0.2 * Math.cos(2 * a)) *
                    (1.2 - 0.3 * u)
            );
        };
    };
    const sheets: Sheet[] = [{ solid: [wholeSheet(scene)], depth: 0 }];
    const hot = dice.whole(2, Math.max(2, levels - 3));
    const trace = coarse ? 6 : 2.6;
    for (let k = 1; k < levels; k++) {
        const y = curve(k);
        // 点睛色只沿着一道波峰露出细细一条，像屏上的信号
        if (k === hot)
            sheets.push({
                solid: [below((x) => y(x) - trace, scene)],
                depth: (k - 0.5) / (levels - 1),
                accent: true,
                rise: 0.8,
            });
        sheets.push({
            solid: [below(y, scene)],
            depth: k / (levels - 1),
            rise: k === hot ? 0.5 : 1,
        });
    }
    return { sheets, focus: [center, top * 0.5] };
}
