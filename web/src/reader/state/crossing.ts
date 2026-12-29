// crossing —— 同一处文字在重排视图里和在左右两栏里各在哪里。换模式、跳回、存进度都靠它。

import type { ReadingSpot } from "../../api/client";
import { other, type DocId, type Pos } from "../logic/alignment";
import { clamp } from "../logic/paneUtils";
import { FOCUS_LINE } from "../logic/sync";
import { pdfToSpot, spotToPdf } from "../pdf/pdfSpot";
import type { ReaderStore } from "./readerStore";

/** 读到哪里：在某一栏里，或在重排视图里 */
export type Place = { side: DocId; pos: Pos } | { spot: ReadingSpot };

/** 文章开头 */
const TOP: ReadingSpot = { block: "", fraction: 0, part: 0 };

export const spotOfSeq = (seq: number): ReadingSpot => ({
    block: "",
    fraction: 0,
    seq,
    part: 0,
});

export interface Crossing {
    /** 在某一栏的位置；重排视图里的这一段没有对到 PDF 上时为 null */
    toPane(place: Place, side: DocId): Pos | null;
    toReading(place: Place): ReadingSpot;
}

export function createCrossing(store: ReaderStore): Crossing {
    const indexOf = (side: DocId) =>
        side === "translated" ? store.seqIndexZh() : store.seqIndexEn();
    /** 没有 PDF 时，两栏是一段一页排的 */
    const rows = () => store.dual()?.chunks ?? [];

    const fromSpot = (spot: ReadingSpot, side: DocId): Pos | null => {
        if (!spot.block && spot.seq === undefined)
            return { page: 1, fraction: 0 };
        let pos: Pos | null;
        if (store.view() === "pdf") {
            const peer = other(side);
            const there = spotToPdf(indexOf(peer), spot);
            pos =
                spotToPdf(indexOf(side), spot) ??
                (there && store.mapper()(there, peer));
        } else {
            const at = rows().findIndex(({ seq }) => seq === spot.seq);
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
        toReading(place) {
            if ("spot" in place) return place.spot;
            const { side, pos } = place;
            if (store.view() === "pdf")
                return pdfToSpot(indexOf(side), pos) ?? TOP;
            const seq = rows()[pos.page - 1]?.seq;
            if (seq === undefined) return TOP;
            return { ...spotOfSeq(seq), part: clamp(pos.fraction, 0, 1) };
        },
    };
}
