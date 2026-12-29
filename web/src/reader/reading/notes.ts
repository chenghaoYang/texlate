// 脚注：通篇连续编号，正文里只留号码，全文列在每一章的末尾。

import type { DocBlock, DocInline } from "../../api/client";
import type { NoteMark } from "./inline";

export interface Note {
    number: number;
    en: DocInline[];
    zh: DocInline[] | null;
}

export interface Notes {
    /** 正文里的脚注 → 编号，原文与译文各有一份 */
    numbers: ReadonlyMap<DocInline, number>;
    /** 内容块编号 → 排在它前面的脚注；空串是全文末尾 */
    before: ReadonlyMap<string, readonly Note[]>;
}

const isNote = (part: DocInline): part is NoteMark =>
    typeof part !== "string" && part.type === "note";

function marksIn(parts: readonly DocInline[]): NoteMark[] {
    return parts.flatMap((part) => {
        if (typeof part === "string") return [];
        if (isNote(part)) return [part];
        return "children" in part ? marksIn(part.children ?? []) : [];
    });
}

/** 一条脚注通常自成译块，译文挪动了次序也能凭序号认出来 */
const seqOf = (note: NoteMark): number | undefined => {
    const [first] = note.children;
    return typeof first === "object" && first.type === "chunk"
        ? first.seq
        : undefined;
};

/** 内容块里的全部双语文字，按阅读的先后 */
function* textsIn(
    value: unknown,
): Generator<{ en: DocInline[]; zh?: DocInline[] | null }> {
    if (Array.isArray(value)) for (const item of value) yield* textsIn(item);
    else if (value && typeof value === "object") {
        if ("en" in value && Array.isArray(value.en))
            yield value as { en: DocInline[]; zh?: DocInline[] | null };
        else for (const inner of Object.values(value)) yield* textsIn(inner);
    }
}

export function readNotes(blocks: readonly DocBlock[]): Notes {
    const numbers = new Map<DocInline, number>();
    const before = new Map<string, Note[]>();
    let count = 0;
    let open: Note[] = [];
    const settle = (id: string) => {
        if (open.length) before.set(id, open);
        open = [];
    };
    for (const block of blocks) {
        const chapter = block.type === "heading" && block.level === 1;
        if (chapter || block.type === "references") settle(block.id);
        for (const { en, zh } of textsIn(block)) {
            const theirs = marksIn(zh ?? []);
            marksIn(en).forEach((mark, at) => {
                const seq = seqOf(mark);
                const peer =
                    theirs.find((t) => seq !== undefined && seqOf(t) === seq) ??
                    theirs[at];
                numbers.set(mark, ++count);
                if (peer) numbers.set(peer, count);
                open.push({
                    number: count,
                    en: mark.children,
                    zh: peer?.children ?? null,
                });
            });
        }
    }
    settle("");
    return { numbers, before };
}
