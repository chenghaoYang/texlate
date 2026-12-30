// 按空格翻一屏：上一屏的最后两行留在新一屏的顶上，眼睛不用重新找位置。

import { INSET, sightOf } from "../logic/sight";

const KEPT_LINES = 2;

/** `y` 附近那一行文字的上缘；落在图或公式上时没有 */
function lineTop(scroller: HTMLElement, y: number): number | undefined {
    const box = scroller.getBoundingClientRect();
    for (const x of [0.5, 0.35, 0.65]) {
        const hit = document.caretPositionFromPoint?.(
            box.left + box.width * x,
            y,
        );
        const node = hit?.offsetNode;
        if (!(node instanceof Text) || !scroller.contains(node)) continue;
        const at = Math.max(0, Math.min(hit!.offset, node.length - 1));
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + 1);
        const rect = range.getClientRects()[0];
        if (rect && Math.abs(rect.top - y) < 2 * rect.height) return rect.top;
    }
}

/** 翻一屏，返回接着读的那一行现在多高。`line` 是正文一行的高度 */
export function turn(
    scroller: HTMLElement,
    direction: 1 | -1,
    line: number,
): number {
    const sight = sightOf(scroller);
    const kept = KEPT_LINES * line;
    const edge =
        direction > 0
            ? sight.bottom - kept - line / 2
            : sight.top + INSET + kept;
    const top = lineTop(scroller, edge) ?? edge;
    const before = scroller.scrollTop;
    scroller.scrollTop +=
        direction > 0 ? top - sight.top - INSET : top + line - sight.bottom;
    // 翻到头时滚不满一屏
    return direction > 0
        ? top + kept - (scroller.scrollTop - before)
        : sight.top + INSET;
}
