// 读到哪里：阅读线在窗口上方五分之一处，落在哪个内容块、哪个译块的几分之几处。

import type { ReadingSpot } from "../../api/client";
import { quoted } from "./dom";

/** 文章开头，连题目一起露出来 */
export const START: ReadingSpot = { block: "", fraction: 0, part: 0 };
export const atStart = ({ block, seq }: ReadingSpot): boolean =>
    !block && seq === undefined;

interface Extent {
    top: number;
    bottom: number;
}

/** 看得见的那些；另一种语言藏着，量不出位置 */
const shown = (box: Element) => box.getClientRects().length > 0;

const extent = (boxes: readonly Element[]): Extent => {
    const rects = boxes.map((box) => box.getBoundingClientRect());
    return {
        top: Math.min(...rects.map((rect) => rect.top)),
        bottom: Math.max(...rects.map((rect) => rect.bottom)),
    };
};

/** `y` 在这一段里的几分之几处；在外面时取 0 或 1 */
const part = ({ top, bottom }: Extent, y: number): number =>
    Math.min(Math.max((y - top) / Math.max(bottom - top, 1), 0), 1);

/** 一块里看得见的译块；同一个译块可能被公式断成几截 */
function chunksIn(top: HTMLElement): Map<number, HTMLElement[]> {
    const out = new Map<number, HTMLElement[]>();
    const own = top.matches("[data-chunk]") ? [top] : [];
    for (const box of [
        ...own,
        ...top.querySelectorAll<HTMLElement>("[data-chunk]"),
    ]) {
        if (!shown(box)) continue;
        const seq = Number(box.dataset.chunk);
        const parts = out.get(seq);
        if (parts) parts.push(box);
        else out.set(seq, [box]);
    }
    return out;
}

/** 离 `y` 最近的译块。这一块没有时（插图、公式）往前找最近的一段 */
function nearest(
    tops: readonly HTMLElement[],
    at: number,
    y: number,
): Pick<ReadingSpot, "seq" | "part"> {
    for (let index = at; index >= 0; index--) {
        let best = Infinity;
        let found: { seq: number; part: number } | undefined;
        for (const [seq, boxes] of chunksIn(tops[index])) {
            const range = extent(boxes);
            const gap = Math.max(range.top - y, y - range.bottom, 0);
            if (gap >= best) continue;
            best = gap;
            found = { seq, part: part(range, y) };
        }
        if (found) return found;
    }
    return { part: 0 };
}

/** 窗口里高度为 `y` 的一行在文章的哪里，在题目那里就算开头；`tops` 是顶层内容块，按阅读顺序 */
export function spotAt(
    tops: readonly HTMLElement[],
    y: number,
): ReadingSpot | null {
    let low = 0;
    let high = tops.length;
    while (low < high) {
        const middle = (low + high) >>> 1;
        if (tops[middle].getBoundingClientRect().top <= y) low = middle + 1;
        else high = middle;
    }
    if (!tops.length) return null;
    if (!low) return START;
    const at = low - 1;
    const top = tops[at];
    return {
        block: top.dataset.block ?? "",
        fraction: part(extent([top]), y),
        ...nearest(tops, at, y),
    };
}

/** 那一处现在的高度（窗口坐标）；还没有排进版面时为 `null` */
export function heightOf(root: Element, spot: ReadingSpot): number | null {
    const measure = (name: string, id: string, at: number) => {
        const boxes = [
            ...root.querySelectorAll(`[data-${name}=${quoted(id)}]`),
        ].filter(shown);
        if (!boxes.length) return null;
        const { top, bottom } = extent(boxes);
        return top + at * (bottom - top);
    };
    const chunk = () =>
        spot.seq === undefined
            ? null
            : measure("chunk", String(spot.seq), spot.part);
    const block = () =>
        spot.block ? measure("block", spot.block, spot.fraction) : null;
    // 读在一段文字中间时按译块算，换语言、换字号都准；读在图或公式上时按内容块算
    const inside = spot.part > 0 && spot.part < 1;
    return inside ? (chunk() ?? block()) : (block() ?? chunk());
}
