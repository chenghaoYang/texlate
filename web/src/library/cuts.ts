// 空论文库的剪纸：一面书架，隔板高低错落，只有一格里斜靠着一页纸，别的都空着。

import { BLEED, type Design, type Point, type Sheet } from "../art/scene";
import { polygon, rect, wholeSheet } from "../art/shapes";

interface Box {
    x: number;
    y: number;
    w: number;
    h: number;
}

/** 每深一层，格子四周收进多少，又往视线正中收拢多少 */
const STEP = 0.85;
const RECEDE = 0.014;
/** 隔板有多厚 */
const BOARD = 3.2;
/** 从上到下的几排：占画面高度的多少，竖隔板从哪里开始、各格多宽。宽度轮流用 */
const ROWS = [
    { from: -0.2, to: 0.255, start: -9, widths: [36, 25, 47, 31] },
    { from: 0.255, to: 0.665, start: -22, widths: [38, 52, 27, 41] },
    { from: 0.665, to: 1.2, start: -4, widths: [27, 33, 44, 25] },
];
/** 放着那页纸的是第几排第几格 */
const HOME = [1, 1];

const PAGE = { w: 21, h: 27.2, turn: -0.15 };
/** 纸上的字：离左上角多远、多长、多粗。第一行是题目 */
const LINES = [
    [3.2, 4, 11.5, 1.7],
    [3.2, 8.6, 14.6, 0.85],
    [3.2, 11.2, 14.6, 0.85],
    [3.2, 13.8, 14.6, 0.85],
    [3.2, 16.4, 9.2, 0.85],
];

export const shelves: Design = (scene) => {
    const { w, h, levels } = scene;
    const steps = levels - 1;
    const eye: Point = [w * 0.42, h * 0.46];

    const boxes = ROWS.map(({ from, to, start, widths }) => {
        const row: Box[] = [];
        for (let x = start, i = 0; x < w + BLEED; i++) {
            const width = widths[i % widths.length];
            row.push({
                x: x + BOARD / 2,
                y: h * from + BOARD / 2,
                w: width - BOARD,
                h: h * (to - from) - BOARD,
            });
            x += width;
        }
        return row;
    });
    /** 离最前面 back 层的地方，这一格还看得见多大 */
    const at = (box: Box, back: number): Box => {
        const near = 1 - RECEDE * back;
        const inset = STEP * back;
        return {
            x: eye[0] + (box.x - eye[0]) * near + inset,
            y: eye[1] + (box.y - eye[1]) * near + inset,
            w: box.w * near - 2 * inset,
            h: box.h * near - 2 * inset,
        };
    };
    const sheets: Sheet[] = [{ solid: [wholeSheet(scene)], depth: 0 }];
    const [row, column] = HOME;
    for (let k = 1; k <= steps; k++) {
        // 立在这一层的剪口上，脚被它挡住一点
        if (k === steps - 1) sheets.push(...page(at(boxes[row][column], 1)));
        sheets.push({
            solid: [wholeSheet(scene)],
            cut: boxes
                .flat()
                .map((box) => at(box, steps - k))
                .map(({ x, y, w, h }) => rect(x, y, w, h)),
            depth: k / steps,
            rise: k === steps ? 1.2 : 0.8,
        });
    }
    return { sheets, focus: eye };
};

/** 一页纸立在格子里，斜靠着左边；两张叠着，剪出来的字露出下面那张的颜色 */
function page(box: Box): Sheet[] {
    const { w, h, turn } = PAGE;
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    // 左下角着地，左上角挨着隔板
    const foot: Point = [box.x + 0.4 - h * sin, box.y + box.h + 0.5];
    const place = ([x, y]: Point): Point => [
        foot[0] + x * cos - (y - h) * sin,
        foot[1] + x * sin + (y - h) * cos,
    ];
    const patch = (x: number, y: number, w: number, h: number) =>
        polygon(
            (
                [
                    [x, y],
                    [x + w, y],
                    [x + w, y + h],
                    [x, y + h],
                ] as Point[]
            ).map(place),
        );
    const whole = patch(0, 0, w, h);
    return [
        { solid: [whole], depth: 0.2, accent: true, rise: 2.6 },
        {
            solid: [whole],
            cut: LINES.map(([x, y, long, thick]) => patch(x, y, long, thick)),
            depth: 1,
            rise: 0.12,
            rests: true,
        },
    ];
}
