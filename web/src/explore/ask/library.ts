// 能拿来问的论文：这段提问里谈到的在前，接着是论文库里读得了的，最近读过的靠前；
// 最后是稍后读里还没收进来的。

import { api, type PaperCard } from "../../api/client";
import { searchText, searchWords } from "../../library";
import { cardOf } from "../../library/card";
import { readable } from "../../library/desk";
import { entriesOf } from "../../library/entries";
import { paperOf } from "../../library/shelf";
import { taskStore } from "../../stores/tasks";
import { savedPapers } from "../papers";

const ARXIV = "arxiv:";

/** 库外的论文只读得到摘要。后来收进库里的，在当时的回答里仍是库外的 */
export const isOutside = (key: string): boolean => key.startsWith(ARXIV);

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

/** 一篇论文可能有的两个键：在库里的编号，和它在 arXiv 上的编号 */
const namesOf = ({ key, arxiv_id }: PaperCard): string[] =>
    arxiv_id ? [key, ARXIV + arxiv_id] : [key];

/** 可以指定的论文，每篇只列一次。库里有的都用库里那张名片；从库里删掉的不再列 */
export function offered(
    talk: readonly PaperCard[],
    library: readonly PaperCard[],
): PaperCard[] {
    const owned = new Map(
        library.flatMap((paper) => namesOf(paper).map((name) => [name, paper])),
    );
    const own = (paper: PaperCard) =>
        namesOf(paper).flatMap((name) => owned.get(name) ?? [])[0];
    const known = new Set<string>();
    return [
        ...talk.flatMap(
            (paper) => own(paper) ?? (isOutside(paper.key) ? paper : []),
        ),
        ...library,
        ...savedPapers().filter((paper) => !own(paper)),
    ].filter(({ key }) => !known.has(key) && known.add(key));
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

/** 只知道编号的库外论文，先拿编号当题目；名片取不到时也照样能问它 */
export function bareCard(key: string): PaperCard {
    const id = key.slice(ARXIV.length);
    const title = `arXiv:${id}`;
    return {
        key,
        arxiv_id: id,
        title,
        short: title,
        short_zh: title,
        art: { motif: "field", hue: 255, seed: 0 },
        abstract: "",
        authors: [],
        citations: null,
        image: "",
        likes: null,
        match: 0,
        nick: "",
        org: "",
        published: "",
        reasons: [],
        saved: false,
        seen: false,
        stars: null,
        summary: "",
        task_id: "",
        title_zh: "",
        topics: [],
        views: null,
    };
}

/** 键换成名片，手边没有的向服务器要。库外的要不到也留着，库里的要不到就是删掉了 */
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
                    () => (isOutside(key) ? bareCard(key) : undefined),
                ),
        ),
    );
    return found.filter((paper): paper is PaperCard => !!paper);
}
