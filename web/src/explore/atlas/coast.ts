// 海岸：按相似排列时，每一处是哪座岛。岛名放在哪、航线怎么走都要先知道这个。
// 岸线与画面上的是同一条，见 paint/grain.ts。

import type { Chart, Paper } from "./chart";
import type { Point } from "./curve";
import { createField, islandAt, raise } from "./field";
import type { Box, Layout } from "./lenses";

export interface Coast {
    cols: number;
    rows: number;
    /** 一格多宽，以及第一格的左上角，世界坐标 */
    step: number;
    left: number;
    top: number;
    /** 每格是哪座岛，水面为 -1 */
    isle: Int16Array;
    /** 任意一处是哪座岛，比格子精确 */
    at(x: number, y: number): number;
}

/** 每格盖住高度场的几格；全图时一格约 7 像素 */
const COARSE = 2;

/** present 是在场的论文，缺省为全部；认一遍要三毫秒 */
export function coastOf(
    { papers, isles }: Chart,
    layout: Layout,
    present?: ReadonlySet<Paper>,
): Coast {
    const field = createField();
    raise(
        field,
        {
            count: papers.length,
            x: layout.x,
            y: layout.y,
            mass: Float32Array.from(papers, (paper) =>
                !present || present.has(paper) ? 1 : 0,
            ),
            island: Uint8Array.from(papers, (paper) => paper.isle),
        },
        isles.length,
        layout.reach,
    );
    const step = field.cell * COARSE;
    const cols = Math.floor(field.cols / COARSE);
    const rows = Math.floor(field.rows / COARSE);
    const { left, top } = field;
    const at = (x: number, y: number) => islandAt(field, x, y);
    const isle = new Int16Array(cols * rows);
    for (let j = 0; j < rows; j++)
        for (let i = 0; i < cols; i++)
            isle[j * cols + i] = at(
                left + (i + 0.5) * step,
                top + (j + 0.5) * step,
            );
    return { cols, rows, step, left, top, isle, at };
}

/** 这一处或四周 more 以内有没有这座岛的地 */
export const landNear = (
    coast: Coast,
    isle: number,
    [x, y]: Point,
    more: number,
): boolean =>
    [0, 0.5, 1].some((far) =>
        [0, 1, 2, 3, 4, 5, 6, 7].some((turn) => {
            const angle = (turn * Math.PI) / 4;
            return (
                coast.at(
                    x + Math.cos(angle) * more * far,
                    y + Math.sin(angle) * more * far,
                ) === isle
            );
        }),
    );

/** 一座岛露出水面的范围，不指明时是全部陆地；整座没在水下时缺省 */
export function extentOf(
    { cols, step, left, top, isle }: Coast,
    index?: number,
): Box | undefined {
    let [a, b, c, d] = [Infinity, Infinity, -1, -1];
    isle.forEach((owner, cell) => {
        if (index === undefined ? owner < 0 : owner !== index) return;
        const i = cell % cols;
        const j = (cell - i) / cols;
        a = Math.min(a, i);
        b = Math.min(b, j);
        c = Math.max(c, i + 1);
        d = Math.max(d, j + 1);
    });
    return c < 0
        ? undefined
        : [left + a * step, top + b * step, left + c * step, top + d * step];
}
