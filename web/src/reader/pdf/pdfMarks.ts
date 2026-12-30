// 重排稿的内容块在 PDF 里的位置。正文按译块找（pdfSpot）；小标题、插图、表格多半不在译块里，
// 按源码里的标签找；连标签也没有的，靠着前后的邻居放。

import type {
    Alignment,
    DocBlock,
    ReadingDocument,
    ReadingSpot,
} from "../../api/client";
import type { DocId, Pos } from "../logic/alignment";
import { clamp } from "../logic/paneUtils";
import { START } from "../reading/spot";
import { chunkAt, chunkOn, coords, NEAR, type Line } from "./pdfSpot";

/** 标签贴在哪里；知道图有多高时连高度一起，按页高的比例算 */
interface Mark {
    pos: Pos;
    height?: number;
}

/** 一个顶层内容块，和认出它用的译块、标签 */
export interface Row {
    id: string;
    type: DocBlock["type"];
    seqs: ReadonlySet<number>;
    mark?: Record<DocId, Mark>;
}

/** 图表只知道从哪里开始时，当它有这么高 */
const FLOAT_HEIGHT = 0.15;

/** 一块数据里出现过的编号和译块，按先后 */
function* namesIn(value: unknown): Generator<string | number> {
    if (Array.isArray(value)) for (const item of value) yield* namesIn(item);
    else if (value && typeof value === "object") {
        const { id, seq } = value as { id?: unknown; seq?: unknown };
        if (typeof id === "string") yield id;
        if (typeof seq === "number") yield seq;
        for (const inner of Object.values(value)) yield* namesIn(inner);
    }
}

/** 重排稿的顶层内容块，按阅读顺序 */
export function rowsOf(
    { blocks, labels, references }: ReadingDocument,
    alignment?: Alignment,
): Row[] {
    const figures = new Map(alignment?.regions?.map((r) => [r.id, r]));
    const marks = new Map<string, Record<DocId, Mark>>();
    for (const { key, original, translated } of alignment?.references ?? []) {
        const figure = figures.get(original.dest);
        const mark = (side: DocId, pos: Pos): Mark => ({
            pos,
            height: figure && figure[side].end - figure[side].start,
        });
        marks.set(key, {
            original: mark("original", original),
            translated: mark("translated", translated),
        });
    }
    /** 内容块编号 → 贴在它上面的标签 */
    const marked = new Map<string | number, Record<DocId, Mark>>();
    for (const [label, id] of Object.entries(labels)) {
        const mark = marks.get(label);
        if (mark && !marked.has(id)) marked.set(id, mark);
    }
    const cited = references.find(({ key }) => marks.has(key));
    return blocks.map((block) => {
        const names = [...namesIn(block)];
        const known = names.find((name) => marked.has(name));
        const { id, type } = block;
        return {
            id,
            type,
            seqs: new Set(names.filter((name) => typeof name === "number")),
            mark:
                type === "references"
                    ? cited && marks.get(cited.key)
                    : marked.get(known ?? ""),
        };
    });
}

/** 一块在线上从哪里开始 */
interface Place {
    /** 第几块 */
    at: number;
    /** 在正文里；图表浮在别处，前后的邻居不能拿它当准 */
    flow: boolean;
    from: number;
    /** 图表到哪里为止 */
    to?: number;
    /** 是靠标签找到的 */
    marked: boolean;
    /** 块里最后一个译块 */
    last?: number;
}

/** 一份 PDF 的线，连同重排稿里各块在线上的位置 */
export interface Track extends Line {
    rows: readonly Row[];
    /** 按阅读顺序。找不到的不在里面，说不准在哪一栏的图表左右各有一处 */
    places: readonly Place[];
}

function placesOf(rows: readonly Row[], line: Line, side: DocId): Place[] {
    const out: Place[] = [];
    /** 后面那一块正文从哪里开始 */
    let next = Infinity;
    for (let at = rows.length - 1; at >= 0; at--) {
        const { type, seqs, mark } = rows[at];
        const flow = type !== "float";
        const ranks = [...seqs]
            .flatMap((seq) => line.rank.get(seq) ?? [])
            .sort((a, b) => a - b);
        const [first, last] = [ranks[0], ranks.at(-1)].map((rank) =>
            rank === undefined ? undefined : line.lands[rank],
        );
        const base = { at, flow, last: last?.seq };
        const { pos, height = FLOAT_HEIGHT } = mark?.[side] ?? {};
        const spots = pos ? coords(line, pos) : [];
        // 标签不说自己在哪一栏；正文里的一块总在后面那一块之前
        const near = spots.findLast((spot) => spot <= next) ?? spots[0];
        // 标签贴在段落中间的公式上时，这一段从它自己的开头算
        const marks = (flow && spots.length ? [near] : spots).filter(
            (from) => !first || from < first.from,
        );
        const tall = pos && line.cols.has(pos.page) ? height / 2 : height;
        const found: Place[] = marks.length
            ? marks.map((from) => ({
                  ...base,
                  from,
                  to: flow ? undefined : from + tall,
                  marked: true,
              }))
            : first
              ? [{ ...base, from: first.from, marked: false }]
              : [];
        out.unshift(...found);
        if (flow && found.length) next = found[0].from;
    }
    return out;
}

export function trackOf(line: Line, rows: readonly Row[], side: DocId): Track {
    const places = placesOf(rows, line, side);
    const stops = [...line.stops, ...places.map(({ from }) => from)];
    return { ...line, stops: stops.sort((a, b) => a - b), rows, places };
}

/** 第几块里 `fraction` 那么高的一处；译块和标签都没有对上时没有 */
export function blockAt(
    { places }: Track,
    at: number,
    fraction: number,
): number | undefined {
    const place = places.find((place) => place.at === at);
    if (!place) return undefined;
    const { from, to = from } = place;
    return from + fraction * (to - from);
}

/** 自己没有位置的一块靠着邻居放：小标题挨着后面那一段，别的接在前面那一段的末尾 */
export function beside(track: Track, at: number): number {
    const { rows, places } = track;
    const next = places.find((place) => place.flow && place.at > at);
    if (next && rows[at].type === "heading") return next.from;
    const before = places.findLast((place) => place.flow && place.at < at);
    if (!before) return 1;
    const { last, from } = before;
    return (last === undefined ? null : chunkAt(track, last, 1)) ?? from;
}

/** 线上的一处在重排稿的哪里 */
export function spotOn(track: Track, y: number): ReadingSpot {
    const { lands, rows, places } = track;
    const near = y + NEAR;
    const landings: { from: number; to?: number; at?: number }[] = [
        ...lands,
        ...places.filter(({ marked }) => marked),
    ].sort((a, b) => a.from - b.from);
    const found = landings.findLastIndex(
        ({ from, to = Infinity }) => from <= near && near <= to,
    );
    const { from = 0, to, at } = landings[found] ?? {};
    if (at === undefined) {
        // 第一段正文之前是题目、作者和摘要
        const text = places.find(({ flow }) => flow);
        const above = text && near < text.from;
        return (above ? null : chunkOn(track, y)) ?? START;
    }
    const end = to ?? landings[found + 1]?.from ?? from + 1;
    const share = (y - from) / Math.max(end - from, NEAR);
    return { block: rows[at].id, fraction: clamp(share, 0, 1), part: 0 };
}
