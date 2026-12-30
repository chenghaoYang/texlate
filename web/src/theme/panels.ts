/**
 * 一张图里哪几块本来就是深底：分割结果、深度图、代码窗口。换成浅底会读错，和照片一样原样留着。
 * 只有黑白的不算，例如流程图里黑底白字的方框，那是画出来的一个元素，换过来照样读得懂。
 */

import type { Box } from "./photos";

/** 小格的边长；一格里深的占到这么多才算 */
const TILE = 10;
const FILLED = 0.9;
/** 短边不到这么长的多半是图标和粗线 */
const SMALLEST = 80;
/** 三个通道都不超过它算深；最亮与最暗的通道差到这么多算有颜色 */
const DARK = 56;
const VIVID = 60;
/** 整块里深的、有颜色的各至少占几成；四条边上深的至少占几成 */
const [GROUND, COLOURED, EDGE] = [0.5, 0.01, 0.8];
/** 看边时往里挪几个点，躲开圆角 */
const INSET = 4;

export function panelsIn({ data, width, height }: ImageData): Box[] {
    const isDark = (at: number) =>
        data[at]! <= DARK && data[at + 1]! <= DARK && data[at + 2]! <= DARK;
    /** 从一点起，每隔几步看一点，深的占几成 */
    const share = (x: number, y: number, across: number, down: number) => {
        let dark = 0;
        const count = Math.max(across, down);
        const step = (across > down ? 1 : width) * 4;
        for (let i = 0, at = (y * width + x) * 4; i < count; i++, at += step)
            if (isDark(at)) dark++;
        return dark / count;
    };
    const rowOf = (box: Box, y: number) =>
        share(box.left, y, box.right - box.left, 1);
    const columnOf = (box: Box, x: number) =>
        share(x, box.top, 1, box.bottom - box.top);

    const fit = (box: Box): Box => {
        const fitted = { ...box };
        while (fitted.left > 0 && columnOf(box, fitted.left - 1) >= EDGE)
            fitted.left--;
        while (fitted.right < width && columnOf(box, fitted.right) >= EDGE)
            fitted.right++;
        while (fitted.top > 0 && rowOf(box, fitted.top - 1) >= EDGE)
            fitted.top--;
        while (fitted.bottom < height && rowOf(box, fitted.bottom) >= EDGE)
            fitted.bottom++;
        return fitted;
    };
    const isPanel = (box: Box): boolean => {
        const [w, h] = [box.right - box.left, box.bottom - box.top];
        if (Math.min(w, h) < SMALLEST) return false;
        const edges = [
            rowOf(box, box.top + INSET),
            rowOf(box, box.bottom - 1 - INSET),
            columnOf(box, box.left + INSET),
            columnOf(box, box.right - 1 - INSET),
        ];
        if (Math.min(...edges) < EDGE) return false;
        let dark = 0;
        let vivid = 0;
        for (let y = box.top; y < box.bottom; y++)
            for (let x = box.left; x < box.right; x++) {
                const at = (y * width + x) * 4;
                if (isDark(at)) dark++;
                else if (isVivid(data[at]!, data[at + 1]!, data[at + 2]!))
                    vivid++;
            }
        return dark >= w * h * GROUND && vivid >= w * h * COLOURED;
    };
    return clusters(width, height, isDark).map(fit).filter(isPanel);
}

const isVivid = (r: number, g: number, b: number) =>
    Math.max(r, g, b) - Math.min(r, g, b) >= VIVID;

/** 深的格子连成片，各取外框 */
function clusters(
    width: number,
    height: number,
    isDark: (at: number) => boolean,
): Box[] {
    const across = Math.floor(width / TILE);
    const down = Math.floor(height / TILE);
    const filled = (left: number, top: number) => {
        let dark = 0;
        for (let y = top; y < top + TILE; y++)
            for (let x = left; x < left + TILE; x++)
                if (isDark((y * width + x) * 4)) dark++;
        return dark >= TILE * TILE * FILLED;
    };
    const rest = new Set<number>();
    for (let y = 0; y < down; y++)
        for (let x = 0; x < across; x++)
            if (filled(x * TILE, y * TILE)) rest.add(y * across + x);
    const boxes: Box[] = [];
    for (const start of rest) {
        rest.delete(start);
        const queue = [start];
        const box = { left: across, top: down, right: 0, bottom: 0 };
        for (const tile of queue) {
            const [x, y] = [tile % across, Math.floor(tile / across)];
            box.left = Math.min(box.left, x);
            box.top = Math.min(box.top, y);
            box.right = Math.max(box.right, x + 1);
            box.bottom = Math.max(box.bottom, y + 1);
            for (let v = y - 1; v <= y + 1; v++)
                for (let u = x - 1; u <= x + 1; u++) {
                    const next = v * across + u;
                    if (u >= 0 && u < across && rest.delete(next))
                        queue.push(next);
                }
        }
        boxes.push({
            left: box.left * TILE,
            top: box.top * TILE,
            right: box.right * TILE,
            bottom: box.bottom * TILE,
        });
    }
    return boxes;
}
