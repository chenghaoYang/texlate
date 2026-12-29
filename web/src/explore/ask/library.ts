// 能拿来问的论文：论文库里读得了的，最近读过的在前；其次是稍后读里还没收进来的。

import { api, type PaperCard } from "../../api/client";
import { searchText, searchWords } from "../../library";
import { cardOf } from "../../library/card";
import { readable } from "../../library/desk";
import { entriesOf } from "../../library/entries";
import { paperOf } from "../../library/shelf";
import { taskStore } from "../../stores/tasks";
import { savedPapers } from "../papers";

/** 论文库里读得了的论文 */
export const libraryPapers = (): PaperCard[] =>
    entriesOf(taskStore.state.tasks, paperOf)
        .filter(readable)
        .sort(
            (a, b) =>
                (b.task.last_read_at ?? 0) - (a.task.last_read_at ?? 0) ||
                b.task.created_at - a.task.created_at,
        )
        .map(cardOf);

/** 稍后读里不在论文库的，接在后面 */
export function withSaved(library: readonly PaperCard[]): PaperCard[] {
    const known = new Set(
        library.flatMap(({ key, arxiv_id }) => [key, `arxiv:${arxiv_id}`]),
    );
    return [...library, ...savedPapers().filter(({ key }) => !known.has(key))];
}

export function search(
    papers: readonly PaperCard[],
    query: string,
): PaperCard[] {
    const words = searchWords(query);
    return papers.filter((paper) => {
        const all = searchText(
            [
                paper.title,
                paper.title_zh,
                paper.arxiv_id,
                ...paper.authors,
                ...paper.topics,
            ].join(" "),
        );
        return words.every((word) => all.includes(word));
    });
}

/** 键换成名片；手边没有的向服务器要，要不到的略去 */
export async function cardsOf(
    keys: readonly string[],
    known: readonly PaperCard[],
): Promise<PaperCard[]> {
    const found = await Promise.all(
        keys.map(
            (key) =>
                known.find((paper) => paper.key === key) ??
                api.paperDetail(key).then(
                    ({ paper }) => paper,
                    () => undefined,
                ),
        ),
    );
    return found.filter((paper): paper is PaperCard => !!paper);
}
