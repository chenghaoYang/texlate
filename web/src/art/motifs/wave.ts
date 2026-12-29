// 视频与信号：波一层层推进，声音有长有短，水纹漾开，噪声里显出形状。

import type { Composition, Design, Point, Scene, Sheet } from "../scene";
import { below, pill, polygon, smoothLoop } from "../shapes";
import { ground, medal, pits, roomy, sink } from "../stack";

/** 同一列波逐层推进，波幅在焦点处最大，向两侧平息 */
function swell(scene: Scene): Composition {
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
            const calm = 0.34 + 0.66 * Math.exp(-(((x - center) / reach) ** 2));
            const a = (x / length) * Math.PI * 2 + phase;
            return (
                base -
                crest *
                    calm *
                    (Math.cos(a) + 0.2 * Math.cos(2 * a)) *
                    (1.2 - 0.3 * u)
            );
        };
    };
    const sheets: Sheet[] = [ground(scene)];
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

/** 一段声音的波形：长短不一的圆头槽，越响剪得越深 */
function pulse(scene: Scene): Composition {
    const { w, h, open, levels, coarse, dice } = scene;
    const middle = (roomy(scene) ? h : open) / 2;
    const count = coarse ? 5 : Math.round(w / 10.5);
    const pitch = w / count;
    const thick = pitch * 0.66;
    const beats = [0, 1, 2].map((i) => ({
        at: (i + dice.between(0.25, 0.75)) / 3,
        size: dice.between(0.55, 1),
        wide: dice.between(0.08, 0.15),
    }));
    const cells = Array.from({ length: count }, (_, i) => {
        const x = (i + 0.5) / count;
        const loud =
            Math.min(
                1,
                beats.reduce(
                    (sum, { at, size, wide }) =>
                        sum + size * Math.exp(-(((x - at) / wide) ** 2)),
                    0.1,
                ),
            ) * dice.between(0.74, 1);
        const half = Math.max(thick / 2, middle * 0.84 * loud);
        return {
            loud,
            deep: Math.max(1, Math.round((0.2 + 0.8 * loud) * (levels - 1))),
            cut: (inset: number) => {
                const slim = thick - inset * 0.3;
                const long = Math.max(slim, 2 * (half - inset));
                return pill(
                    (i + 0.5) * pitch - slim / 2,
                    middle - long / 2,
                    slim,
                    long,
                );
            },
        };
    });
    const loudest = cells.reduce((a, b) => (b.loud > a.loud ? b : a));
    return {
        sheets: pits(scene, cells, coarse ? 4 : 2, loudest, 0.45),
        focus: [w / 2, middle],
    };
}

/** 绕着一处转一圈，每个方向各有远近 */
const around = (
    [x, y]: Point,
    stretch: number,
    count: number,
    far: (angle: number) => number,
): Point[] =>
    Array.from({ length: count }, (_, i) => {
        const angle = (i / count) * Math.PI * 2;
        const r = far(angle);
        return [x + Math.cos(angle) * r * stretch, y + Math.sin(angle) * r];
    });

/** 水纹从一处漾开，每一圈的起伏都接着上一圈 */
function ripple(scene: Scene): Composition {
    const { w, h, open, dice } = scene;
    const full = roomy(scene);
    const floor = full ? h : open;
    const side = dice.pick([-1, 1]);
    const centre: Point = [
        w * (0.5 + side * dice.between(0.16, 0.3)),
        floor * (full ? dice.between(0.34, 0.6) : dice.between(0.16, 0.3)),
    ];
    const lobes = dice.whole(5, 7);
    const start = dice.between(0, Math.PI * 2);
    const drift = dice.between(0.9, 1.5) * side;
    const reach = full ? h * 0.62 : (open - centre[1]) * 0.94;
    const stretch = Math.max(1, Math.min(1.7, (w * 0.62) / reach));
    const opening = (u: number, margin: number) => [
        smoothLoop(
            around(centre, stretch, 72, (angle) => {
                const phase = start + (1 - u) * drift;
                const wobble =
                    0.075 * Math.sin(lobes * angle + phase) +
                    0.035 * Math.sin((lobes - 3) * angle - 2 * phase);
                return reach * (0.14 + 0.86 * u) * (1 + wobble) - margin;
            }),
        ),
    ];
    return { sheets: sink(scene, opening), focus: centre };
}

/** 去噪：外面几层的边毛糙杂乱，越往里越平顺，最里面是一枚完整的圆 */
function denoise(scene: Scene): Composition {
    const { coarse, dice } = scene;
    const { centre, radius } = medal(scene);
    const grain = [5, 11, 17, 26].map((turns, i) => ({
        turns,
        size: [0.5, 0.45, 0.5, 0.42][i],
        phase: dice.between(0, Math.PI * 2),
    }));
    const rough = coarse ? grain.slice(0, 2) : grain;
    const opening = (u: number, margin: number) => [
        polygon(
            around(centre, 1, 150, (angle) => {
                const noise = rough.reduce(
                    (sum, { turns, size, phase }) =>
                        sum + size * Math.sin(turns * angle + phase),
                    0,
                );
                return (
                    radius * (0.32 + 0.51 * u) * (1 + 0.17 * u * u * noise) -
                    margin
                );
            }),
        ),
    ];
    return { sheets: sink(scene, opening), focus: centre };
}

export const wave: readonly Design[] = [swell, pulse, ripple, denoise];
