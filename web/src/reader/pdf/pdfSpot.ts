// 重排视图与 PDF 之间换算位置：两边都认得译块，块内再按比例。

import type { ReadingSpot } from "../../api/client";
import { colShare, type Pos } from "../logic/alignment";
import { clamp } from "../logic/paneUtils";
import { containingSeqIn, type SeqIndex } from "./pdfSeq";

/** 换到 PDF 时，从这一段的开头最多往下走这么多页。段落后面跟着大图时按比例会走进图里，
 *  限住之后这一段的开头总还在窗口里 */
const FARTHEST = 0.12;

/** 阅读顺序上的坐标：双栏的页先左栏后右栏 */
const order = (index: SeqIndex, pos: Pos): number =>
    pos.page + (index.colsByPage.has(pos.page) ? colShare(pos) : pos.fraction);

/** 一个译块从哪里到哪里，到下一个译块的开头为止 */
function range(index: SeqIndex, seq: number): [number, number] | null {
    const at = index.idxBySeq.get(seq);
    if (at === undefined) return null;
    const from = order(index, index.lands[at].pos);
    for (const { pos } of index.lands.slice(at + 1)) {
        const to = order(index, pos);
        if (to > from) return [from, to];
    }
    return [from, from];
}

export function spotToPdf(index: SeqIndex, spot: ReadingSpot): Pos | null {
    const span = spot.seq === undefined ? null : range(index, spot.seq);
    if (!span) return null;
    const [from, to] = span;
    const at = from + Math.min(spot.part * (to - from), FARTHEST);
    const page = Math.floor(at);
    const share = at - page;
    if (!index.colsByPage.has(page)) return { page, fraction: share };
    return { page, fraction: share < 0.5 ? share * 2 : share * 2 - 1 };
}

/** 在第一个译块之前（题目、作者那一段）时为 null */
export function pdfToSpot(index: SeqIndex, pos: Pos): ReadingSpot | null {
    const seq =
        containingSeqIn(index, pos) ??
        index.projLands.findLast(({ pos: land }) => land.page <= pos.page)?.seq;
    if (seq === undefined) return null;
    const land = index.lands[index.idxBySeq.get(seq)!].pos;
    const [from, to] = range(index, seq)!;
    // 滚动位置只有高度，没有左右；找到的译块在哪一栏就按哪一栏算
    const at = order(
        index,
        land.page === pos.page ? { ...pos, x: land.x } : pos,
    );
    const part = to > from ? clamp((at - from) / (to - from), 0, 1) : 0;
    return { block: "", fraction: 0, seq, part };
}
