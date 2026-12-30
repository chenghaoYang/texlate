// 高效推理：用台阶去近似一道坡、一个圆、一条曲线。每一层是一档精度，越往里台阶越细。

import { BLEED } from "../scene";
import type { Composition, Design, Point, Scene } from "../scene";
import { polygon, rect } from "../shapes";
import { medal, pits, roomy, sink, standing } from "../stack";

/** 阶梯井：两侧台阶一路往下，在底部收成窄窄一格 */
function well(scene: Scene): Composition {
    const { w, h, open, coarse, dice } = scene;
    const floor = roomy(scene) ? h * dice.between(0.84, 0.94) : open;
    const centre = w * dice.between(0.38, 0.62);
    /** 每下降一格往里收多少：画幅越宽台阶越平缓，左右不一样陡 */
    const spread = Math.min(1.25, (w * 0.5) / floor);
    const slope = [0, 0].map(() => spread * dice.between(0.78, 1.15));
    const opening = (u: number, margin: number) => {
        const half = (coarse ? 9 : 4.5) * (0.9 + 0.9 * u) - margin * 0.5;
        const rise = (coarse ? 20 : 12) * (0.5 + 0.5 * u);
        const flank = (sign: 1 | -1): Point[] => {
            const points: Point[] = [];
            const lean = slope[sign === 1 ? 1 : 0];
            let y = floor * (0.5 + 0.5 * u) - margin;
            for (let s = 0; y > -BLEED - margin; y -= rise, s++) {
                const x = centre + sign * (half + s * rise * lean);
                points.push([x, y], [x, y - rise]);
            }
            return points;
        };
        return [polygon([...flank(-1), ...flank(1).reverse()])];
    };
    return { sheets: sink(scene, opening), focus: [centre, floor * 0.3] };
}

/** 方块拼出来的圆：最外一圈只有几格，越往里越圆 */
function dial(scene: Scene): Composition {
    const { coarse } = scene;
    const { centre, radius } = medal(scene);
    const opening = (u: number, margin: number) => {
        const r = radius * (0.16 + 0.84 * u);
        const block = r / Math.round(coarse ? 4 - 2 * u : 7 - 3.4 * u);
        const rows = Math.round(r / block);
        const scale = 1 - margin / r;
        const right: Point[] = [];
        for (let j = -rows; j < rows; j++) {
            const across = Math.sqrt(rows * rows - (j + 0.5) ** 2);
            const x = Math.max(1, Math.round(across)) * block;
            right.push([x, j * block], [x, (j + 1) * block]);
        }
        const left = right.map(([x, y]): Point => [-x, y]).reverse();
        return [
            polygon(
                [...right, ...left].map(([x, y]): Point => [
                    centre[0] + x * scale,
                    centre[1] + y * scale,
                ]),
            ),
        ];
    };
    return { sheets: sink(scene, opening), focus: centre };
}

/** 一段楼梯，从一角一级级走到底 */
function flight(scene: Scene): Composition {
    const { w, h, open, coarse, dice } = scene;
    const floor = roomy(scene) ? h * dice.between(0.84, 0.94) : open;
    const mirror = dice() > 0.5;
    const slope = Math.min(1.5, (w * 0.62) / floor) * dice.between(0.9, 1.1);
    const place = ([x, y]: Point): Point => [mirror ? w - x : x, y];
    const opening = (u: number, margin: number) => {
        const rise = (coarse ? 25 : 14.5) * (0.5 + 0.5 * u);
        let x = w * (0.88 - 0.26 * u) + margin;
        let y = floor * (0.4 + 0.6 * u) - margin;
        const points: Point[] = [[w + BLEED, y]];
        for (; y > -BLEED; y -= rise, x -= rise * slope)
            points.push([x, y], [x, y - rise]);
        points.push([w + BLEED, y]);
        return [polygon(points.map(place))];
    };
    return {
        sheets: sink(scene, opening),
        focus: place([w * 0.86, floor * 0.2]),
    };
}

/** 一条曲线被量化成一排柱子，越高的剪得越深 */
function bars(scene: Scene): Composition {
    const { w, levels, coarse, dice } = scene;
    const { tall, foot, y } = standing(scene);
    const count = coarse ? 5 : Math.round(w / 8.6);
    const pitch = w / count;
    const peak = dice.between(0.22, 0.78);
    const other = peak + (peak > 0.5 ? -1 : 1) * dice.between(0.36, 0.48);
    const hill = (x: number, at: number, wide: number) =>
        Math.exp(-(((x - at) / wide) ** 2));
    const cells = Array.from({ length: count }, (_, i) => {
        const x = (i + 0.5) / count;
        const value =
            0.2 +
            0.7 * hill(x, peak, 0.2) +
            0.36 * hill(x, other, 0.14) +
            dice.between(-0.08, 0.08);
        const top = tall * 0.92 * Math.min(1, value);
        return {
            top,
            deep: Math.max(1, Math.round(value * (levels - 1))),
            cut: (inset: number) => {
                const [a, b] = [y(foot), y(Math.max(1, top - inset))];
                return rect(i * pitch, Math.min(a, b), pitch, Math.abs(a - b));
            },
        };
    });
    const best = cells.reduce((a, b) => (b.top > a.top ? b : a));
    return {
        sheets: pits(scene, cells, coarse ? 5 : 2.4, best),
        focus: [peak * w, y(tall * 0.5)],
    };
}

export const strata: readonly Design[] = [well, dial, flight, bars];
