// 把整篇文档拼成一页，并记下每一章从哪里开始。

import type { DocBlock, ReadingDocument } from "../../api/client";
import { forEachSliced } from "../logic/sync";
import { draw, noteList, type Sheet } from "./blocks";
import { plain } from "./inline";
import { readNotes } from "./notes";

export interface Page {
    sheet: Sheet;
    /** 顶层内容块，按阅读顺序 */
    tops: HTMLElement[];
}

/**
 * 从头往下拼，拼一段让出一帧，大文档不会卡住窗口；`onGrow` 在每一段之后调用。
 * 中途取消时返回 `null`。
 */
export async function layOut(
    doc: ReadingDocument,
    body: HTMLElement,
    cancelled: () => boolean,
    onGrow: (page: Page) => void,
): Promise<Page | null> {
    const notes = readNotes(doc.blocks);
    const sheet: Sheet = {
        references: new Map(doc.references.map((ref) => [ref.key, ref])),
        notes: notes.numbers,
        originals: new Map(),
        places: new Map(),
    };
    const page: Page = { sheet, tops: [] };
    const settle = (id: string) => {
        const list = notes.before.get(id);
        if (list) body.append(noteList(list, sheet));
    };
    body.replaceChildren();
    await forEachSliced(
        doc.blocks,
        (block) => {
            settle(block.id);
            const box = draw(block, sheet);
            body.append(box);
            page.tops.push(box);
            onGrow(page);
        },
        cancelled,
    );
    if (cancelled()) return null;
    settle("");
    onGrow(page);
    return page;
}

// ---------------------------------------------------------------- 目录

export interface Entry {
    id: string;
    level: number;
    number: string;
    zh: string;
    en: string;
    appendix: boolean;
}

const DEEPEST = 2;

/** 目录只列到二级标题 */
export const contentsOf = (blocks: readonly DocBlock[]): Entry[] =>
    blocks.flatMap((block) => {
        if (block.type !== "heading" || block.level > DEEPEST) return [];
        const en = plain(block.text.en);
        return [
            {
                id: block.id,
                level: block.level,
                number: block.number,
                zh: block.text.zh ? plain(block.text.zh) : en,
                en,
                appendix: block.appendix,
            },
        ];
    });

/** 正文到哪一块为止：参考文献和附录都不算 */
export const mainPart = (blocks: readonly DocBlock[]): DocBlock[] => {
    const end = blocks.findIndex(
        (block) =>
            block.type === "references" ||
            (block.type === "heading" && block.appendix),
    );
    return end < 0 ? [...blocks] : blocks.slice(0, end);
};
