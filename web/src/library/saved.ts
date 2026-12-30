// 论文库里的「稍后读」。清单与今日、榜单共用一份：那边存的是 arXiv 论文，
// 这边是任务，因此按论文而不是按键来认。

import type { PaperCard } from "../api/client";
import { canonArxivKey } from "../arxivId";
import {
    isSaved,
    savedCard,
    savedPapers,
    send,
    type Named,
} from "../explore/papers";
import { perform } from "../stores/undo";
import { cardOf } from "./card";
import { titleOf, type Item, type Outside } from "./entries";
import { s } from "./strings";
import { inLibrary, trash } from "./trash";

/** 清单里存的可能是任何一个译本 */
const namesOf = (item: Item): Named[] =>
    item.task
        ? item.editions.map((task) => ({
              key: `task:${task.task_id}`,
              arxiv_id: task.arxiv_id ?? "",
          }))
        : [item.card];
const keptCard = (item: Item): PaperCard | undefined =>
    namesOf(item).map(savedCard).find(Boolean);

export const isKept = (item: Item): boolean => namesOf(item).some(isSaved);

/**
 * 存了、还没有收进来的，刚存的在前。删掉的论文连同它的记号都在「最近删除」里，放回来
 * 就又有了，这里不另列一份。
 */
export function outsiders(): Outside[] {
    const papers = savedPapers().filter(({ task_id }) => !task_id);
    if (!papers.length) return [];
    const known = new Set(
        [...inLibrary(), ...trash()].map((task) =>
            canonArxivKey(task.arxiv_id),
        ),
    );
    return papers
        .filter(({ arxiv_id }) => !known.has(canonArxivKey(arxiv_id)))
        .map((card) => ({ id: card.key, card }));
}

/** 给出每一项是倒数第几个存入的；没存的排在最前 */
export function keptOrder(): (item: Item) => number {
    const at = new Map(savedPapers().map(({ key }, index) => [key, index]));
    return (item) => at.get(keptCard(item)?.key ?? "") ?? -1;
}

/** 加入或移出稍后读，几篇合成一步，可以一起撤销 */
export async function keep(
    items: readonly Item[],
    saved: boolean,
): Promise<void> {
    const changing = items.filter((item) => isKept(item) !== saved);
    if (!changing.length) return;
    const cards = changing.map((item) => keptCard(item) ?? cardOf(item));
    const write = (next: boolean) => send(cards, next ? "save" : "unsave");
    await perform({
        key: "library:saved",
        label: (saved ? s.keptDone : s.unkeptDone)(
            cards.length,
            titleOf(changing[0]),
        ),
        about: changing.map((item) => item.task?.task_id ?? item.id),
        queued: true,
        undo: () => write(!saved),
        redo: () => write(saved),
    });
}
