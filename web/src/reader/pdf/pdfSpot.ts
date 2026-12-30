// 把一份 PDF 按阅读的先后拉成一条线：坐标是页码加页内比例，双栏的页左栏占前一半、右栏占后一半。
// 每个译块在线上占一段，重排视图与 PDF 之间按它换算位置。

import type { ReadingSpot } from "../../api/client";
import { colOf, type Pos } from "../logic/alignment";
import { clamp } from "../logic/paneUtils";
import type { SeqIndex } from "./pdfSeq";

/** 换到 PDF 时，从这一段的开头最多往下走这么多页。段落后面跟着大图时按比例会走进图里，
 *  限住之后这一段的开头总还在窗口里 */
const FARTHEST = 0.12;
/** 滚动位置存一次、取一次之间的误差 */
export const NEAR = 0.002;
/** 这么多页的右半边有译块才算双栏的论文。单栏里跟在行内标题后面的段落、表格里的格子也从右半边
 *  开始，只看一页会认错 */
const TWO_COLUMNS = 0.6;

export interface Line {
    /** 哪几页是双栏 */
    cols: ReadonlySet<number>;
    /** 译块各从哪里开始，按先后 */
    lands: readonly { seq: number; from: number }[];
    /** 译块排在第几个 */
    rank: ReadonlyMap<number, number>;
    /** 一个译块到这里为止：下一个译块、小标题或插图的开头，按先后 */
    stops: readonly number[];
}

const along = (cols: Line["cols"], pos: Pos, col: number): number =>
    pos.page + (cols.has(pos.page) ? (col + pos.fraction) / 2 : pos.fraction);

const lines = new WeakMap<SeqIndex, Line>();

export function lineOf(index: SeqIndex): Line {
    const made = lines.get(index);
    if (made) return made;
    const { colsByPage, byPage } = index;
    const cols =
        colsByPage.size > byPage.size * TWO_COLUMNS
            ? colsByPage
            : new Set<number>();
    const lands = index.lands
        .map(({ seq, pos }) => ({ seq, from: along(cols, pos, colOf(pos)) }))
        .sort((a, b) => a.from - b.from);
    const rank = new Map(lands.map(({ seq }, at) => [seq, at]));
    const line = { cols, lands, rank, stops: lands.map(({ from }) => from) };
    lines.set(index, line);
    return line;
}

/** 页面上的一处在线上的哪里。双栏的页滚动时只知道高度，左右两栏各有一处 */
export const coords = ({ cols }: Line, pos: Pos): number[] =>
    (cols.has(pos.page) && pos.x == null ? [0, 1] : [colOf(pos)]).map((col) =>
        along(cols, pos, col),
    );

export function posAt({ cols }: Line, at: number): Pos {
    const page = Math.floor(at);
    const share = at - page;
    if (!cols.has(page)) return { page, fraction: share };
    return { page, fraction: share < 0.5 ? share * 2 : share * 2 - 1 };
}

function range(
    { lands, rank, stops }: Line,
    seq: number,
): [number, number] | null {
    const at = rank.get(seq);
    if (at === undefined) return null;
    const { from } = lands[at];
    return [from, stops.find((stop) => stop > from) ?? from];
}

export function chunkAt(line: Line, seq: number, part: number): number | null {
    const span = range(line, seq);
    if (!span) return null;
    const [from, to] = span;
    return from + Math.min(part * (to - from), FARTHEST);
}

/** 线上的一处在哪个译块里；在第一个译块之前时为 null */
export function chunkOn(line: Line, y: number): ReadingSpot | null {
    // 正好停在一段的开头时，差一点点就会算成前一段
    const seq = line.lands.findLast(({ from }) => from <= y + NEAR)?.seq;
    if (seq === undefined) return null;
    const [from, to] = range(line, seq)!;
    const part = to > from ? clamp((y - from) / (to - from), 0, 1) : 0;
    return { block: "", fraction: 0, seq, part };
}
