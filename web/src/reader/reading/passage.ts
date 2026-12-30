// 一段话的原文和译文，写成可以粘贴的文字；复制译文、原文和双语对照都从这里取。
// 另外排一份，不进页面：在 PDF 里也取得到，宏已经展开，引文是编号，和重排页上看到的一样。

import type { DocBlock, ReadingDocument } from "../../api/client";
import type { Passage } from "../cmd/commands";
import { textOf } from "../cmd/plainText";
import { draw, noteList, type Sheet } from "./blocks";
import { el } from "./dom";
import { readNotes } from "./notes";

/** 这一块里有哪些译块；段首的小标题和脚注各是一个 */
function seqsIn(value: unknown, found = new Set<number>()): Set<number> {
    if (Array.isArray(value)) for (const item of value) seqsIn(item, found);
    else if (value && typeof value === "object") {
        if ("seq" in value && typeof value.seq === "number")
            found.add(value.seq);
        for (const inner of Object.values(value)) seqsIn(inner, found);
    }
    return found;
}

/** 单排这一块，连同它的脚注，两种语言都写出来 */
function drawn(block: DocBlock, references: Sheet["references"]): HTMLElement {
    const notes = readNotes([block]);
    const sheet: Sheet = {
        references,
        notes: notes.numbers,
        originals: new Map(),
        places: new Map(),
    };
    const box = el("div", "", draw(block, sheet));
    for (const list of notes.before.values()) box.append(noteList(list, sheet));
    for (const write of sheet.originals.values()) write();
    return box;
}

/** 译块所在的整段。同一段里的几个译块指向同一个 `Passage`，重排稿里没有的不在结果里 */
export function passagesIn(
    doc: ReadingDocument,
    seqs: Iterable<number>,
): Map<number, Passage> {
    const wanted = new Set(seqs);
    const references = new Map(doc.references.map((ref) => [ref.key, ref]));
    const out = new Map<number, Passage>();
    for (const block of doc.blocks) {
        const here = [...seqsIn(block)].filter((seq) => wanted.has(seq));
        if (!here.length) continue;
        const box = drawn(block, references);
        const written = new Map<Element, Passage>();
        for (const seq of here) {
            const chunk = box.querySelector(`[data-chunk="${seq}"]`);
            const whole =
                chunk?.closest(".read-p") ??
                chunk?.closest(".read-pair, .read-one");
            if (!whole) continue;
            let passage = written.get(whole);
            if (!passage) {
                passage = { en: textOf(whole, "en"), zh: textOf(whole, "zh") };
                written.set(whole, passage);
            }
            out.set(seq, passage);
        }
    }
    return out;
}
