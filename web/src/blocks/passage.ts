// 出处的上下文：在译稿里找到引文所在的段落，取前后文与对应译文。

import { api } from "../api/client";

export interface Passage {
    before: string;
    quote: string;
    after: string;
    translation: string;
}

interface Chunk {
    en?: string;
    zh?: string;
}

const drafts = new Map<string, Promise<Chunk[]>>();

function draft(taskId: string): Promise<Chunk[]> {
    let found = drafts.get(taskId);
    if (!found) {
        found = fetch(api.fileUrl(taskId, "dual.json"))
            .then((res) => (res.ok ? res.json() : { chunks: [] }))
            .then((body: { chunks?: Chunk[] }) => body.chunks ?? []);
        // 没取到就不留着，下次再试
        found.catch(() => drafts.delete(taskId));
        drafts.set(taskId, found);
    }
    return found;
}

/** 译稿里的公式、引用占位符与排版命令换成能读的文字 */
export function plain(text: string): string {
    return text
        .replace(/\s*\[\[\s*(?:CITE|REF|LABEL)\s*_?\d+\s*\]\]/g, "")
        .replace(/\[\[\s*[A-Z]+\s*_?\d+\s*\]\]/g, "…")
        .replace(/\\(?:text|emph|math)\w*\s*\{([^{}]*)\}/g, "$1")
        .replace(/\\[a-zA-Z]+\*?/g, "")
        .replace(/[{}~\\]/g, " ")
        .replace(/\(\s*[;,\s]*\)|（\s*）/g, "")
        .replace(/\s+/g, " ")
        .replace(/ ([.,;:，。；：])/g, "$1")
        .trim();
}

/** 只留字母与数字，并记住每个字符在原文里的位置 */
function fold(text: string): { text: string; at: number[] } {
    const out: string[] = [];
    const at: number[] = [];
    for (let i = 0; i < text.length; i++) {
        const char = text[i];
        if (!/[\p{L}\p{N}]/u.test(char)) continue;
        out.push(char.toLowerCase());
        at.push(i);
    }
    return { text: out.join(""), at };
}

const SENTENCE = /[^.!?。！？]*(?:[.!?。！？]+(?=\s|$|[\p{Script=Han}])|$)/gu;
const sentences = (text: string): string[] =>
    (text.match(SENTENCE) ?? []).map((s) => s.trim()).filter(Boolean);

const CONTEXT = 170;

/** 前后文只留引文旁边的一截，截在词的边界上 */
const tail = (text: string) =>
    text.length > CONTEXT
        ? `…${text.slice(-CONTEXT).replace(/^\S*\s/, "")}`
        : text;
const head = (text: string) =>
    text.length > CONTEXT
        ? `${text.slice(0, CONTEXT).replace(/\s\S*$/, "")}…`
        : text;

/** 两边句数相同就给对应的那一句，否则给整段 */
function matching(en: string, zh: string, start: number): string {
    const left = sentences(en);
    const right = sentences(zh);
    if (left.length !== right.length) return zh;
    let end = 0;
    const index = left.findIndex((sentence) => {
        end = en.indexOf(sentence, end) + sentence.length;
        return start < end;
    });
    return right[index] ?? zh;
}

/** 在一段译稿里定位引文；找不到时返回空 */
export function locate(chunk: Chunk, quote: string): Passage | undefined {
    const en = plain(chunk.en ?? "");
    const page = fold(en);
    const wanted = fold(quote).text;
    const from = wanted ? page.text.indexOf(wanted) : -1;
    if (from < 0) return undefined;
    const start = page.at[from];
    const end = page.at[from + wanted.length - 1] + 1;
    return {
        before: tail(en.slice(0, start)),
        quote: en.slice(start, end),
        after: head(en.slice(end)),
        translation: matching(en, plain(chunk.zh ?? ""), start),
    };
}

/** 引文在这篇译稿里的上下文；没有译稿或对不上时返回空 */
export async function passage(
    taskId: string,
    quote: string,
): Promise<Passage | undefined> {
    for (const chunk of await draft(taskId)) {
        const found = locate(chunk, quote);
        if (found) return found;
    }
    return undefined;
}
