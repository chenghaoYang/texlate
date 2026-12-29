// 系统：一束平行的走线，拐弯只走 45 度，在焊盘处停下；走线一侧的纸整片沉下去一层。

import { channel, circle, parallel, polygon, wholeSheet } from "../shapes";
import { BLEED } from "../scene";
import type { Composition, Point, Scene, Sheet } from "../scene";

interface Run {
    line: Point[];
    /** 停在焊盘处的走线才有 */
    pad?: Point;
}

/** 从末端往回收一段 */
function shorten(line: Point[], by: number): Point[] {
    const [x, y] = line[line.length - 1];
    const [px, py] = line[line.length - 2];
    const k = Math.min(0.92, by / (Math.hypot(x - px, y - py) || 1));
    return [...line.slice(0, -1), [x + (px - x) * k, y + (py - y) * k]];
}

export function circuit(scene: Scene): Composition {
    const { w, open, coarse, dice } = scene;
    const pitch = (coarse ? 17 : 8.4) * dice.between(0.95, 1.08);
    const lanes = coarse ? 2 : 5;
    const mirror = dice() > 0.5;
    const place = (p: Point): Point => [mirror ? w - p[0] : p[0], p[1]];
    // 主束从一侧进来，下一段斜坡，再平着走出去；最下面一条停在文字区上方
    const low = open - (lanes / 2) * pitch - pitch * 0.2;
    const drop = Math.min(low - lanes * pitch * 0.62, w * 0.42);
    const entry = low - Math.max(pitch, drop);
    const bend = w * dice.between(0.12, 0.24);
    const main: Point[] = [
        [-BLEED, entry],
        [bend, entry],
        [bend + (low - entry), low],
        [w + BLEED, low],
    ];
    const shift = (lane: number) => (lane - (lanes - 1) / 2) * pitch;
    const hot = dice.whole(0, lanes - 1);
    const runs: Run[] = [];
    for (let lane = 0; lane < lanes; lane++) {
        const line = parallel(main, shift(lane));
        // 隔一条停一条，停下的位置依次后退，焊盘才排得开
        const stops = lane % 2 === (coarse ? 1 : 0) && lane !== hot;
        const path = stops
            ? shorten(line, BLEED + w * 0.12 + lane * pitch * 0.9)
            : line;
        runs.push({
            line: path.map(place),
            pad: stops ? place(path[path.length - 1]) : undefined,
        });
    }
    if (!coarse) {
        // 上缘再落下一束，停在主束上方，两束不相交
        const from = bend + (low - entry) + pitch * dice.between(1, 2);
        const ceiling = low + shift(0) - pitch * 0.5;
        for (let x = from, lane = 0; x < w - pitch && lane < 4; lane++) {
            const end: Point = [x, ceiling - pitch * (0.9 + (lane % 2) * 1.2)];
            const line: Point[] = [[x, -BLEED], end];
            runs.push({ line: line.map(place), pad: place(end) });
            x += pitch;
        }
    }
    /** 刻穿纸面的走线与焊盘 */
    const trench = runs.flatMap(({ line, pad }) => [
        channel(line, pitch * 0.5),
        ...(pad ? [circle(...pad, pitch * 0.46)] : []),
    ]);
    const sheets: Sheet[] = [
        { solid: [wholeSheet(scene)], depth: 0.12 },
        {
            solid: [channel(runs[hot].line, pitch)],
            depth: 0.4,
            accent: true,
            rise: 0.3,
            rests: true,
        },
    ];
    if (!coarse)
        // 焊盘中央立着的插针，与沉下去的那层纸一样高
        sheets.push({
            solid: runs.flatMap(({ pad }) =>
                pad ? [circle(...pad, pitch * 0.17)] : [],
            ),
            depth: 0.62,
            rise: 0.6,
            rests: true,
        });
    sheets.push({
        solid: [wholeSheet(scene)],
        cut: trench,
        depth: 0.62,
        rise: 0.9,
    });
    const brim = parallel(main, shift(0) - pitch * 0.5);
    const corners: Point[] = [
        [w + BLEED, -BLEED],
        [-BLEED, -BLEED],
    ];
    const sunk = polygon([...brim, ...corners].map(place));
    sheets.push({
        solid: [wholeSheet(scene)],
        cut: [sunk, ...trench],
        depth: 1,
        rise: 1.2,
    });
    return { sheets, focus: [mirror ? w * 0.3 : w * 0.7, open * 0.4] };
}
