// citations —— 引用锚面索引与文献条目抽取。
// 两条本地供给路（缺一即降级为「只有跳转没有卡」）：
//   ①buildCiteIndex(dual)：eprint 链主路——chunks[].ph 里 [[BIB_n]]→\bibitem
//     反查 bibkey→条目；条目正文=同 chunk en 中该 token 至下一 BIB token
//     的子串（掩码经 phText 解出可读文本）。`\bibliography{x}` 也产 BIB
//     token 但值非 \bibitem——按 ph 值前缀过滤。
//   ②printedEntry(doc,dest)：pdf.js named dest → 目标页 textContent
//     兜底——.bbl/无 ph 链条目不进 chunks 但 cite.<key> 锚仍在。
// 远端元数据不进本模块——服务端 refs 代理回包由 ReaderView 持有、
// 以 citeMeta 回调注入卡片。

import type { DualJson, RefMeta } from "../../api/client";
import { canonArxivKey } from "../../arxivId";
import { PH_TOKEN_RX, phText, RESIDUE_RULES } from "../logic/markdown";

export type { RefMeta };

export interface BibEntry {
    /** bibkey（\bibitem{key} / cite.<key> 锚名后缀） */
    key: string;
    /** 文献表序号（BIB 文档序 1-based；lazy dest 路未知为 0） */
    order: number;
    /** 显示标签：\bibitem[label] 优先，否则 [order] */
    label: string;
    /** 条目正文（掩码已解、排版残件已清的可读文本） */
    text: string;
    arxivId?: string;
    doi?: string;
}

export interface CiteIndex {
    /** bibkey 或 cite.<key> dest → 条目 */
    lookup(keyOrDest: string): BibEntry | undefined;
    entries(): BibEntry[];
    size: number;
}

const BIBITEM_VAL_RX = /^\\bibitem\b/;
const BIBITEM_KEY_RX = /\\bibitem\s*(?:\[([^\]]*)\]\s*)?\{([^}]*)\}/;

/** 新式 arXiv ID：YYMM.NNNNN——yymm 硬约束（year∈91..今年 | month∈01..12）
    防 `\d{4}.\d{4}` 式误报（research §3.1） */
function validNewArxivId(yymm: string): boolean {
    const yy = Number(yymm.slice(0, 2));
    const mm = Number(yymm.slice(2, 4));
    const curYY = new Date().getFullYear() % 100;
    const okYY = (yy >= 91 && yy <= 99) || (yy >= 0 && yy <= curYY);
    return okYY && mm >= 1 && mm <= 12;
}

/** 条目文本 → arXiv ID / DOI（本地抽取行动链接 + 远端解析的键） */
export function extractRefIds(text: string): {
    arxivId?: string;
    doi?: string;
} {
    let arxivId: string | undefined;
    const m1 =
        /(?:arxiv\.org\/(?:abs|pdf)\/|arXiv[:\s])([a-z-]+\/\d{7}|\d{4}\.\d{4,5})(?:v\d+)?/i.exec(
            text,
        ) ?? /\b(\d{4}\.\d{4,5})(?:v\d+)?\b/.exec(text);
    if (m1) {
        const id = m1[1];
        if (id.includes("/") || validNewArxivId(id.slice(0, 4))) arxivId = id;
    }
    // 匹配裸 DOI（不带 doi.org/ 或 doi: 前缀的形式），与带前缀分支保持一致并在尾部剥离标点
    const m2 =
        /(?:doi\.org\/|doi[:\s]+)(10\.\d{4,9}\/\S+)/i.exec(text) ??
        /\b(10\.\d{4,9}\/\S+)/.exec(text);
    const doi = m2?.[1]?.replace(/[.,;\])}]+$/, "");
    return { arxivId, doi };
}

/**
 * arXiv/DOI 匹配键归一化（条目标识与任务行 arxiv_id 两侧均经此归一化后比较），
 * 直接复用 arxivId.ts 的 canonArxivKey。
 */
export const canonRefId = canonArxivKey;

/** 文本级掩码解析 + 排版残件清理（unmaskLatex 的纯字符串对应物） */
function cleanBibText(raw: string, ph: Record<string, string>): string {
    let s = raw.replace(PH_TOKEN_RX, (_m, kind: string, n: string) => {
        const body = ph[`[[${kind}_${n}]]`];
        return body != null ? (phText(kind, body) ?? "") : "";
    });
    for (let i = 0; i < 3; i++) {
        const prev = s;
        for (const [rx, rep] of RESIDUE_RULES) s = s.replace(rx, rep);
        if (s === prev) break;
    }
    return s.replace(/\s{2,}/g, " ").trim();
}

/** dual.json chunks → bibkey 索引；无 \bibitem 时 size=0（走兜底路） */
export function buildCiteIndex(dual: DualJson | null | undefined): CiteIndex {
    const map = new Map<string, BibEntry>();
    let order = 0;
    for (const c of dual?.chunks ?? []) {
        const ph = c.ph;
        if (!ph) continue;
        const en = c.en ?? "";
        // chunk 内全部掩码 token 的出现序——BIB token 的条目正文终点是
        // 下一个 BIB token 起点（跨 chunk 的尾条在 chunk 尾截断）
        const toks: { idx: number; end: number; kind: string; n: string }[] =
            [];
        PH_TOKEN_RX.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = PH_TOKEN_RX.exec(en)))
            toks.push({
                idx: m.index,
                end: m.index + m[0].length,
                kind: m[1],
                n: m[2],
            });
        for (let i = 0; i < toks.length; i++) {
            const tk = toks[i];
            if (tk.kind !== "BIB") continue;
            const body = ph[`[[BIB_${tk.n}]]`];
            if (!body || !BIBITEM_VAL_RX.test(body.trim())) continue;
            const km = BIBITEM_KEY_RX.exec(body.trim());
            if (!km) continue;
            const key = km[2].trim();
            const nextBib = toks.slice(i + 1).find((t) => {
                const b = ph[`[[${t.kind}_${t.n}]]`];
                return (
                    t.kind === "BIB" &&
                    b != null &&
                    BIBITEM_VAL_RX.test(b.trim())
                );
            });
            const rawText = en.slice(tk.end, nextBib?.idx ?? en.length);
            const text = cleanBibText(rawText, ph);
            order += 1;
            const label = km[1]?.trim() || `[${order}]`;
            map.set(key, {
                key,
                order,
                label,
                text,
                ...extractRefIds(text),
            });
        }
    }
    return {
        size: map.size,
        lookup(keyOrDest) {
            const key = keyOrDest.startsWith("cite.")
                ? keyOrDest.slice(5)
                : keyOrDest;
            return map.get(key);
        },
        entries() {
            return [...map.values()];
        },
    };
}

// ---------------------------------------------------------------- PDF dest 兜底

export interface PdfDocLike {
    getDestination(name: string): Promise<unknown[] | null>;
    /** pdf.js v6 返回命名目标映射表（含 name-tree 锚） */
    getDestinations?(): Promise<Map<string, unknown[]>>;
    getPageIndex(ref: unknown): Promise<number>;
    getPage(n: number): Promise<PdfPageLike>;
}
export interface PdfPageLike {
    getViewport(o: { scale: number }): {
        height: number;
        width: number;
        convertToViewportPoint?: (x: number, y: number) => [number, number];
    };
    getTextContent(): Promise<{
        items: { str: string; transform: number[] }[];
    }>;
}

export interface DestPoint {
    /** 页引用（getPageIndex 直喂） */
    ref: unknown;
    /** pdf 用户空间 y（bottom-up）；Fit/FitV/XYZ-null 等整页锚为 null */
    y: number | null;
    /** pdf 用户空间 x（仅 XYZ 携带）；缺席 null */
    x: number | null;
}

const numOrNull = (v: unknown): number | null => {
    if (v == null) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
};

/** named/explicit dest 数组 → 落点。y 槽位随 fit 型而变：
    XYZ=[ref,XYZ,left,top,zoom]、FitH/FitBH=[ref,FitH,top]、
    FitR=[ref,FitR,left,bottom,right,top]；Fit/FitB/FitV/FitBV 与
    XYZ null-top 无 y。printedEntry 与 PdfPane destPos 的单一解析点。 */
export function destPointOf(dest: unknown): DestPoint | null {
    if (!Array.isArray(dest) || dest.length < 2) return null;
    const kind = (dest[1] as { name?: string } | undefined)?.name ?? "";
    let x: number | null = null;
    let y: number | null = null;
    if (kind === "XYZ") {
        x = numOrNull(dest[2]);
        y = numOrNull(dest[3]);
    } else if (kind === "FitH" || kind === "FitBH") {
        y = numOrNull(dest[2]);
    } else if (kind === "FitR") {
        y = numOrNull(dest[5]);
    }
    return { ref: dest[0], x, y };
}
