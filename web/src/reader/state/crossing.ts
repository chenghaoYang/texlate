// crossing —— 同一处文字在重排视图里和在左右两栏里各在哪里。换模式、跳回、存进度都靠它。

import { untrack } from "solid-js";
import type { Alignment, ReadingDocument, ReadingSpot } from "../../api/client";
import { other, type DocId, type Pos } from "../logic/alignment";
import { clamp } from "../logic/paneUtils";
import { FOCUS_LINE } from "../logic/sync";
import {
    beside,
    blockAt,
    rowsOf,
    spotOn,
    trackOf,
    type Row,
    type Track,
} from "../pdf/pdfMarks";
import { chunkAt, coords, lineOf, posAt, type Line } from "../pdf/pdfSpot";
import { atStart, START } from "../reading/spot";
import type { ReaderStore } from "./readerStore";

/** 读到哪里：在某一栏里，或在重排视图里 */
export type Place = { side: DocId; pos: Pos } | { spot: ReadingSpot };

export const spotOfSeq = (seq: number): ReadingSpot => ({
    block: "",
    fraction: 0,
    seq,
    part: 0,
});

export interface Crossing {
    /** 在某一栏的位置；重排视图里的这一段没有对到 PDF 上时为 null */
    toPane(place: Place, side: DocId): Pos | null;
    /** `last` 是上次在重排视图里读到的地方：双栏的页分不清看的是哪一栏时，选离它近的 */
    toReading(place: Place, last?: ReadingSpot | null): ReadingSpot;
}

const NONE: readonly Row[] = [];

export function createCrossing(store: ReaderStore): Crossing {
    /** 没有 PDF 时，两栏是一段一页排的 */
    const chunks = () => store.dual()?.chunks ?? [];

    let known:
        | { doc: ReadingDocument; alignment?: Alignment; rows: Row[] }
        | undefined;
    /** 重排稿的内容块；还没有取到时是空的，只能按译块找 */
    const rowsNow = (): readonly Row[] => {
        const doc = store.reflow.doc();
        const alignment = store.info()?.alignment;
        if (!doc) return NONE;
        if (known?.doc !== doc || known.alignment !== alignment)
            known = { doc, alignment, rows: rowsOf(doc, alignment) };
        return known.rows;
    };
    const tracks = new Map<DocId, { line: Line; track: Track }>();
    const trackFor = (side: DocId): Track =>
        untrack(() => {
            const line = lineOf(
                side === "translated" ? store.seqIndexZh() : store.seqIndexEn(),
            );
            const rows = rowsNow();
            const made = tracks.get(side);
            if (made?.line === line && made.track.rows === rows)
                return made.track;
            const track = trackOf(line, rows, side);
            tracks.set(side, { line, track });
            return track;
        });

    /** 这一段只在另一栏里认得出来时，从那边换算过来 */
    const across = (seq: number, part: number, side: DocId): number | null => {
        const peer = trackFor(other(side));
        const there = chunkAt(peer, seq, part);
        if (there === null) return null;
        const pos = store.mapper()(posAt(peer, there), other(side));
        return coords(trackFor(side), pos)[0];
    };
    /** 重排视图里的一处，在这一栏的线上哪里 */
    const along = (spot: ReadingSpot, side: DocId): number | null => {
        const { block, fraction, seq, part } = spot;
        const track = trackFor(side);
        const has = ({ seqs }: Row) => seq !== undefined && seqs.has(seq);
        const at = track.rows.findIndex((row) =>
            block ? row.id === block : has(row),
        );
        const row = at < 0 ? undefined : track.rows[at];
        // 停在图上时，最近的译块可能是前一段的，不能拿来当这张图
        const own = seq !== undefined && (!row || has(row));
        const chunk = own ? chunkAt(track, seq, part) : null;
        const whole = blockAt(track, at, block ? fraction : 0);
        // 停在图上而不在图题的字里，按图算；图题在图下面，按它算会把图挤出窗口
        const pictured = row?.type === "float" && !(part > 0 && part < 1);
        return (
            (pictured ? (whole ?? chunk) : (chunk ?? whole)) ??
            (own ? across(seq, part, side) : null) ??
            (row ? beside(track, at) : null)
        );
    };

    const fromSpot = (spot: ReadingSpot, side: DocId): Pos | null => {
        let pos: Pos | null;
        if (atStart(spot)) {
            pos = { page: 1, fraction: 0 };
        } else if (store.view() === "pdf") {
            const at = along(spot, side);
            pos = at === null ? null : posAt(trackFor(side), at);
        } else {
            const at = chunks().findIndex(({ seq }) => seq === spot.seq);
            pos = at < 0 ? null : { page: at + 1, fraction: spot.part };
        }
        return pos && { ...pos, viewport: FOCUS_LINE };
    };

    return {
        toPane(place, side) {
            if ("spot" in place) return fromSpot(place.spot, side);
            return place.side === side
                ? place.pos
                : store.mapper()(place.pos, place.side);
        },
        toReading(place, last) {
            if ("spot" in place) return place.spot;
            const { side, pos } = place;
            if (store.view() === "pdf") {
                const track = trackFor(side);
                const [left, right = left] = coords(track, pos);
                const was = (last && along(last, side)) ?? left;
                const nearer = Math.abs(right - was) < Math.abs(left - was);
                return spotOn(track, nearer ? right : left);
            }
            const seq = chunks()[pos.page - 1]?.seq;
            if (seq === undefined) return START;
            return { ...spotOfSeq(seq), part: clamp(pos.fraction, 0, 1) };
        },
    };
}
