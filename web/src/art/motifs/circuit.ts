// 系统：电路板上的走线、一分再分的芯片版图，或同时往前走的几条流水线。

import { BLEED } from "../scene";
import type { Composition, Design, Point, Scene, Sheet } from "../scene";
import {
    channel,
    circle,
    parallel,
    pill,
    polygon,
    rect,
    wholeSheet,
} from "../shapes";
import { pits, roomy, type Pit } from "../stack";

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

/** 一束平行的走线，拐弯只走 45 度，在焊盘处停下；走线一侧的纸整片沉下去一层 */
function bus(scene: Scene): Composition {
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

/** 芯片的版图：一块地一分再分，各剪各的深浅 */
function die(scene: Scene): Composition {
    const { w, h, open, levels, coarse, dice } = scene;
    const full = roomy(scene);
    const floor = full ? h + 6 : open - 1;
    const street = coarse ? 5 : 2.4;
    const least = coarse ? 30 : 13;
    const blocks: [x: number, y: number, w: number, h: number][] = [];
    const split = (x: number, y: number, bw: number, bh: number) => {
        const wide = bw >= bh * dice.between(0.85, 1.2);
        const long = wide ? bw : bh;
        // 大块总要再分，小块偶尔留着，大小才错落
        if (long < least * 2 || (long < least * 3.4 && dice() < 0.4)) {
            blocks.push([x, y, bw, bh]);
            return;
        }
        const cut = long * dice.between(0.34, 0.66);
        if (wide) {
            split(x, y, cut, bh);
            split(x + cut, y, bw - cut, bh);
        } else {
            split(x, y, bw, cut);
            split(x, y + cut, bw, bh - cut);
        }
    };
    split(-6, -6, w + 12, floor + 6);
    const step = (least / 2 - street) / (levels + 0.4) + (coarse ? 1 : 0.5);
    const cells = blocks.map(([x, y, bw, bh]): Pit => {
        const room = Math.floor((Math.min(bw, bh) - street - 3) / 2 / step);
        const most = Math.max(1, Math.min(levels - 1, room + 1));
        return {
            deep: dice.whole(1, most),
            cut: (inset) => {
                const by = street / 2 + inset;
                return rect(x + by, y + by, bw - 2 * by, bh - 2 * by);
            },
        };
    });
    // 整块画面里最方正的一大块留给点睛色
    const score = ([x, y, bw, bh]: (typeof blocks)[number]) =>
        Math.min(bw, bh) -
        (Math.abs(x + bw / 2 - w / 2) + Math.abs(y + bh / 2 - floor / 2)) *
            0.12;
    const best = blocks.reduce(
        (a, b, i) => (score(b) > score(blocks[a]) ? i : a),
        0,
    );
    cells[best].deep = Math.min(levels - 1, Math.max(3, cells[best].deep));
    const [x, y, bw, bh] = blocks[best];
    return {
        sheets: pits(scene, cells, step, cells[best]),
        focus: [x + bw / 2, y + bh / 2],
    };
}

/** 几条流水线同时往前走：一段段圆头槽，长短是各步用掉的时间 */
function lanes(scene: Scene): Composition {
    const { w, h, open, levels, coarse, dice } = scene;
    const floor = roomy(scene) ? h : open;
    const rows = Math.max(3, Math.round(floor / (coarse ? 26 : 11.5)));
    const pitch = floor / (rows + 0.35);
    const thick = pitch * 0.68;
    const cells: (Pit & { x: number; y: number; long: number })[] = [];
    for (let j = 0; j < rows; j++) {
        const y = pitch * (j + 0.35) + (pitch - thick) / 2;
        for (let x = dice.between(-26, -4); x < w + 6;) {
            const long = thick * (coarse ? 1.3 : 1) + dice() ** 1.7 * 46;
            // 有的步骤要等前面的，中间空一段
            const gap =
                pitch * 0.32 + (dice() > 0.78 ? dice.between(6, 16) : 0);
            const [left, top] = [x, y];
            cells.push({
                x: left + long / 2,
                y: top + thick / 2,
                long,
                deep: dice.whole(1, levels - 1),
                cut: (inset) =>
                    pill(
                        left + inset,
                        top + inset,
                        Math.max(0.6, long - 2 * inset),
                        Math.max(0.6, thick - 2 * inset),
                    ),
            });
            x += long + gap;
        }
    }
    const inside = cells.filter(
        ({ x, long }) => x - long / 2 > 4 && x + long / 2 < w - 4,
    );
    const best = (inside.length ? inside : cells).reduce((a, b) =>
        b.long > a.long ? b : a,
    );
    best.deep = Math.max(3, Math.min(levels - 1, best.deep));
    return {
        sheets: pits(scene, cells, thick / 2 / (levels + 0.4), best, 0.6),
        focus: [best.x, best.y],
    };
}

export const circuit: readonly Design[] = [bus, die, lanes];
