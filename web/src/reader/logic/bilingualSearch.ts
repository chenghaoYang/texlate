/**
 * 双语全文检索（纯 TS，零 pdfjs 依赖）：在 dual.json 去掉掩码的 en / zh 文本里找，哪一侧命中都
 * 算找到这一段，并借助 seqpos 映射页码。算不算命中由 `findText` 定，与重排正文的查找一致。
 */

import type { DualChunk } from "../../api/client";
import { unmaskText } from "../cite/usagesIndex";
import type { SeqPosMap } from "../pdf/pdfSeq";
import type { DocId } from "./alignment";
import {
    fold,
    matcherOf,
    type FindRules,
    type Folded,
    type Matcher,
    type Span,
} from "./findText";

export type SearchSide = "en" | "zh";

export interface BilingualMatch {
    seq: number;
    side: SearchSide;
    snippet: string;
    matchStart: number;
    matchEnd: number;
    page?: number;
}

export interface BilingualSearchOpts extends FindRules {
    seqpos?: SeqPosMap | null;
    /** 当前阅读侧：用于优先映射该侧页码，及同 chunk 双侧命中时的去重倾向 */
    activeSide?: DocId;
    /** 最多要几段，不写就全要 */
    limit?: number;
}

/** 一侧的文字，按查找时的规则各抹平一份，用到哪份才做哪份 */
interface PreparedSide {
    orig: string;
    folded: Map<string, Folded>;
}

interface PreparedChunk {
    en: PreparedSide | null;
    zh: PreparedSide | null;
}

const SL_PL_RX = /\[\[\s*(?:SL|PL)\s*\]\]/g;

const preparedCache = new WeakMap<DualChunk, PreparedChunk>();

function cleanChunkText(
    raw: string | undefined,
    ph: Record<string, string> | undefined,
): string {
    if (!raw) return "";
    const noMarkers = raw.replace(SL_PL_RX, " ");
    const unmasked =
        noMarkers.includes("[[") ||
        noMarkers.includes("\\") ||
        noMarkers.includes("~") ||
        noMarkers.includes("{-}")
            ? unmaskText(noMarkers, ph ?? {})
            : noMarkers;
    return unmasked.trim();
}

const prepareSide = (orig: string): PreparedSide | null =>
    orig ? { orig, folded: new Map() } : null;

function foldedSide(side: PreparedSide, rules: FindRules): Folded {
    const key = `${!!rules.caseSensitive}|${!!rules.matchDiacritics}`;
    let folded = side.folded.get(key);
    if (!folded) side.folded.set(key, (folded = fold(side.orig, rules)));
    return folded;
}

function prepareChunk(chunk: DualChunk): PreparedChunk {
    const cached = preparedCache.get(chunk);
    if (cached) return cached;
    const enOrig = cleanChunkText(chunk.en, chunk.ph);
    const zhRaw =
        chunk.status && chunk.status !== "ok" && !(chunk.zh ?? "").trim()
            ? ""
            : cleanChunkText(chunk.zh, chunk.ph);
    // 跳过与原文完全相同的未译回退段，避免同一 chunk 产生重复命中
    const zhOrig = zhRaw && zhRaw !== enOrig ? zhRaw : "";
    const prepared: PreparedChunk = {
        en: prepareSide(enOrig),
        zh: prepareSide(zhOrig),
    };
    preparedCache.set(chunk, prepared);
    return prepared;
}

function collapseInlineWs(s: string): string {
    return s.replace(/\s+/g, " ");
}

function buildSnippet(
    orig: string,
    origStart: number,
    origEnd: number,
    radiusBefore = 28,
    radiusAfter = 44,
): { snippet: string; matchStart: number; matchEnd: number } {
    let rawStart = Math.max(0, origStart - radiusBefore);
    if (rawStart > 0) {
        const lim = Math.min(origStart, rawStart + 8);
        for (let k = rawStart; k < lim; k++) {
            if (/\s/.test(orig[k]!)) {
                rawStart = k + 1;
                break;
            }
        }
    }
    const rawEnd = Math.min(orig.length, origEnd + radiusAfter);
    const prefix = collapseInlineWs(
        orig.slice(rawStart, origStart),
    ).trimStart();
    const mid = collapseInlineWs(orig.slice(origStart, origEnd));
    const suffix = collapseInlineWs(orig.slice(origEnd, rawEnd)).trimEnd();
    const lead = rawStart > 0 ? "…" : "";
    const trail = rawEnd < orig.length ? "…" : "";
    const snippet = lead + prefix + mid + suffix + trail;
    const matchStart = lead.length + prefix.length;
    return {
        snippet,
        matchStart,
        matchEnd: matchStart + mid.length,
    };
}

function pageOfSeq(
    seqpos: SeqPosMap | null | undefined,
    seq: number,
    activeSide: DocId,
    matchSide: SearchSide,
): number | undefined {
    const rec = seqpos?.[String(seq)];
    if (!rec) return undefined;
    const preferred = activeSide === "translated" ? rec.t : rec.o;
    if (preferred?.page) return preferred.page;
    const matched = matchSide === "zh" ? rec.t : rec.o;
    if (matched?.page) return matched.page;
    return rec.o?.page ?? rec.t?.page;
}

/** 这一侧的第一处命中 */
function firstIn(
    chunk: PreparedChunk,
    side: SearchSide,
    match: Matcher,
    rules: FindRules,
): (Span & { side: SearchSide; orig: string }) | null {
    const text = chunk[side];
    const hit = text && match(foldedSide(text, rules), 1)[0];
    return hit ? { ...hit, side, orig: text.orig } : null;
}

/**
 * 在双语 dual.json chunks 中搜索 query。
 * 每个 chunk 最多产出一条最优匹配（双侧同时命中时优先 activeSide），按 seq 升序输出，
 * 并尽可能附带 seqpos 页码。
 */
export function searchBilingualChunks(
    chunks: readonly DualChunk[] | null | undefined,
    query: string,
    opts: BilingualSearchOpts = {},
): BilingualMatch[] {
    if (!chunks?.length) return [];
    const match = matcherOf(query, opts);
    if (!match) return [];

    const activeSide: DocId = opts.activeSide ?? "original";
    const preferredSide: SearchSide = activeSide === "translated" ? "zh" : "en";
    const otherSide: SearchSide = preferredSide === "zh" ? "en" : "zh";
    const limit = opts.limit ?? Infinity;

    const results: BilingualMatch[] = [];
    const sorted = [...chunks].sort((a, b) => a.seq - b.seq);

    for (const chunk of sorted) {
        if (results.length >= limit) break;
        const prep = prepareChunk(chunk);
        const picked =
            firstIn(prep, preferredSide, match, opts) ??
            firstIn(prep, otherSide, match, opts);
        if (!picked) continue;

        const snip = buildSnippet(picked.orig, picked.from, picked.to);
        const page = pageOfSeq(opts.seqpos, chunk.seq, activeSide, picked.side);
        results.push({
            seq: chunk.seq,
            side: picked.side,
            ...snip,
            ...(page != null ? { page } : {}),
        });
    }

    return results;
}
