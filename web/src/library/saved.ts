// 论文库里的「稍后读」。清单与今日、榜单共用一份：那边存的是 arXiv 论文，
// 这边是任务，因此按论文而不是按键来认。

import { canonArxivKey } from "../arxivId";
import type { PaperCard } from "../api/client";
import { isSaved, savedPapers, send } from "../explore/papers";
import { perform } from "../stores/undo";
import { cardOf } from "./card";
import { titleOf, type Entry } from "./entries";
import { s } from "./strings";

/** 这篇在清单里的那张卡；不在清单里就是它自己的卡 */
function cardFor(entry: Entry): PaperCard {
    const key = canonArxivKey(entry.task.arxiv_id);
    return (
        savedPapers().find(
            (paper) =>
                entry.editions.some((task) => task.task_id === paper.task_id) ||
                (!!key && canonArxivKey(paper.arxiv_id) === key),
        ) ?? cardOf(entry)
    );
}

export const isKept = (entry: Entry): boolean => isSaved(cardFor(entry));

/** 加入或移出稍后读，几篇合成一步，可以一起撤销 */
export async function keep(
    entries: readonly Entry[],
    saved: boolean,
): Promise<void> {
    const changing = entries.filter((entry) => isKept(entry) !== saved);
    if (!changing.length) return;
    const cards = changing.map(cardFor);
    const write = (next: boolean) =>
        Promise.all(cards.map((card) => send(card, next ? "save" : "unsave")));
    await perform({
        key: "library:saved",
        label: (saved ? s.keptDone : s.unkeptDone)(
            cards.length,
            titleOf(changing[0]),
        ),
        about: changing.map(({ task }) => task.task_id),
        queued: true,
        undo: () => write(!saved),
        redo: () => write(saved),
    });
}
