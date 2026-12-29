// 注意力：一格格深浅不同的权重 —— 菱格、因果掩码、蜂巢，或一个词望向其余各词的弧线。

import type { Composition, Design, Point, Scene } from "../scene";
import { ngon, polygon, rect } from "../shapes";
import { pits, roomy, standing, type Pit } from "../stack";

/** 注意力不是平滑的一团：离焦点越远越浅，远处偶尔也有一格很深 */
function weigh(far: number, luck: number): number {
    const weight = Math.exp(-far * far * 1.7) + (luck > 0.86 ? 0.4 : 0);
    return Math.min(1, weight * (0.72 + 0.4 * luck));
}

/** 一整面菱格，焦点那格最深 */
function quilt(scene: Scene): Composition {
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
    const cells: Pit[] = [];
    let best: Pit | undefined;
    for (let j = -rows; j <= rows; j++)
        for (let i = -columns; i <= columns; i++) {
            const luck = dice();
            if ((i + j) % 2) continue;
            const at: Point = [focus[0] + i * pitch, focus[1] + j * pitch];
            if (at[1] + pitch * 0.96 > open || at[1] < -pitch) continue;
            const far = Math.hypot(at[0] - focus[0], at[1] - focus[1]) / reach;
            const here = !i && !j;
            const cell: Pit = {
                deep: here
                    ? levels - 1
                    : Math.max(1, Math.round(weigh(far, luck) * (levels - 1))),
                cut: (inset) => ngon(at, pitch - bar - inset, 4),
            };
            cells.push(cell);
            if (here) best = cell;
        }
    const step = (pitch - bar) / (levels + 0.4);
    return { sheets: pits(scene, cells, step, best), focus };
}

/** 因果掩码：每个词只看得见它前面的，对角线另一侧的纸原样留着 */
function mask(scene: Scene): Composition {
    const { w, h, open, levels, coarse, dice } = scene;
    const full = roomy(scene);
    const floor = full ? h : open;
    const cell = floor / (coarse ? 4 : full ? 8 : 6);
    const bar = cell * 0.09;
    const columns = Math.ceil(w / cell);
    const rows = Math.round(floor / cell);
    const mirror = dice() > 0.5;
    /** 对角线从哪一列起头 */
    const shift = Math.round((columns - rows) / 2) + dice.whole(0, 1);
    /** 总有一列谁都要看一眼 */
    const anchor = dice.whole(0, 1);
    const cells: Pit[] = [];
    let best: Pit | undefined;
    for (let j = 0; j < rows; j++)
        for (let i = 0; i < columns; i++) {
            const luck = dice();
            const back = j + shift - i;
            if (back < 0) continue;
            const weight =
                back === 0
                    ? 0.72 + 0.28 * luck
                    : i === anchor
                      ? 0.55 + 0.3 * luck
                      : luck ** 2.2 * 0.9;
            const x = mirror ? w - (i + 1) * cell : i * cell;
            const size = cell - 2 * bar;
            const one: Pit = {
                deep: Math.max(1, Math.round(weight * (levels - 1))),
                cut: (inset) =>
                    rect(
                        x + bar + inset,
                        j * cell + bar + inset,
                        size - 2 * inset,
                        size - 2 * inset,
                    ),
            };
            cells.push(one);
            if (back === 0 && j === rows >> 1) best = one;
        }
    if (best) best.deep = levels - 1;
    const step = (cell / 2 - bar) / (levels + 0.6);
    return {
        sheets: pits(scene, cells, step, best),
        focus: [w / 2, floor / 2],
    };
}

/** 一窝蜂巢，边缘参差，四周的纸留着不剪 */
function comb(scene: Scene): Composition {
    const { w, h, open, levels, coarse, dice } = scene;
    const floor = roomy(scene) ? h : open;
    const r = (coarse ? 21 : 10.5) * dice.between(0.94, 1.08);
    const focus: Point = [
        w * dice.between(0.36, 0.64),
        floor * dice.between(0.44, 0.56),
    ];
    const across = Math.sqrt(3) * r;
    const reach = [w * 0.44, floor * 0.46];
    const cells: Pit[] = [];
    let best: Pit | undefined;
    for (let j = -8; j <= 8; j++)
        for (let i = -10; i <= 10; i++) {
            const luck = dice();
            const at: Point = [
                focus[0] + (i + (j % 2) / 2) * across,
                focus[1] + j * r * 1.5,
            ];
            const far = Math.hypot(
                (at[0] - focus[0]) / reach[0],
                (at[1] - focus[1]) / reach[1],
            );
            const here = !i && !j;
            if (!here && far > 0.72 + 0.5 * luck) continue;
            if (at[1] + r > floor - 1) continue;
            const cell: Pit = {
                deep: here
                    ? levels - 1
                    : Math.max(
                          1,
                          Math.round(weigh(far * 0.9, luck) * (levels - 1)),
                      ),
                cut: (inset) => ngon(at, r * 0.92 - inset, 6),
            };
            cells.push(cell);
            if (here) best = cell;
        }
    const step = (r * 0.92) / (levels + 0.6);
    return { sheets: pits(scene, cells, step, best), focus };
}

/** 一句话里的一个词望向其余各词，看得越重弧线越宽越深 */
function glance(scene: Scene): Composition {
    const { w, levels, coarse, dice } = scene;
    const { tall, foot, y } = standing(scene);
    const count = coarse ? 4 : Math.max(6, Math.round(w / 15));
    const mirror = dice() > 0.5;
    const token = (i: number) => {
        const x = w * (0.1 + (0.86 * i) / (count - 1));
        return mirror ? w - x : x;
    };
    const base = tall * (coarse ? 0.16 : 0.12);
    /** 从地面站起来的半圈环 */
    const hoop = (a: number, b: number, thick: number, inset: number) => {
        const x = (a + b) / 2;
        const r = Math.abs(a - b) / 2;
        const high = Math.min(r, tall - base - 8);
        const side = (by: number): Point[] =>
            Array.from({ length: 49 }, (_, i) => {
                const angle = (i / 48) * Math.PI;
                return [
                    x + Math.cos(angle) * (r + by),
                    y(base + Math.sin(angle) * (high + by)),
                ];
            });
        const by = thick / 2 - inset;
        return polygon([...side(by), ...side(-by).reverse()]);
    };
    const favourite = dice.whole(2, count - 1);
    const arcs = Array.from({ length: count - 1 }, (_, i) => {
        const weight = i + 1 === favourite ? 1 : 0.2 + 0.6 * dice() ** 1.6;
        const thick = (coarse ? 13 : 7.4) * (0.42 + 0.58 * weight);
        return {
            deep: Math.max(1, Math.round(weight * (levels - 1))),
            cut: (inset: number) =>
                hoop(token(0), token(i + 1), thick, inset * thick),
        };
    });
    const size = coarse ? 9 : 5;
    const words = Array.from({ length: count }, (_, i): Pit => {
        const x = token(i);
        const [a, b] = [y(Math.max(foot, base * 0.24)), y(base + 0.6)];
        return {
            deep: levels - 1,
            cut: () =>
                rect(x - size / 2, Math.min(a, b), size, Math.abs(a - b)),
        };
    });
    const chosen = arcs[favourite - 1];
    return {
        sheets: pits(scene, [...arcs, ...words], 0.42 / levels, chosen, 0.55),
        focus: [w / 2, y(tall * 0.4)],
    };
}

export const lattice: readonly Design[] = [quilt, mask, comb, glance];
