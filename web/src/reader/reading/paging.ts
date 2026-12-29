// 按空格翻一屏：上一屏的最后两行留在新一屏的顶上，眼睛不用重新找位置。

/** 顶上留出的空，翻过去的第一行不贴着窗口边 */
const INSET = 20;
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

/**
 * 翻一屏，返回新露出来的第一行现在的高度（窗口坐标），好在旁边做个记号；
 * 已经到头时没有。`line` 是正文一行的高度。
 */
export function turn(
    scroller: HTMLElement,
    direction: 1 | -1,
    line: number,
): number | undefined {
    const box = scroller.getBoundingClientRect();
    const kept = KEPT_LINES * line;
    const before = scroller.scrollTop;
    if (direction > 0) {
        const edge = box.bottom - kept - line / 2;
        const top = lineTop(scroller, edge) ?? edge;
        scroller.scrollTop += top - box.top - INSET;
        const moved = scroller.scrollTop - before;
        return moved > 1 ? box.bottom - moved : undefined;
    }
    const edge = box.top + INSET + kept;
    const top = lineTop(scroller, edge) ?? edge;
    scroller.scrollTop -= box.bottom - top - line;
    const moved = before - scroller.scrollTop;
    return moved > 1 ? box.top + moved : undefined;
}
