// 论文库里的「稍后读」。清单与今日、榜单共用一份：那边存的是 arXiv 论文，
// 这边是任务，因此按论文而不是按键来认。

import { canonArxivKey } from "../arxivId";
import type { PaperCard } from "../api/client";
import { isSaved, react, savedPapers } from "../explore/papers";
import { did } from "../stores/undo";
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
    const cards = entries
        .filter((entry) => isKept(entry) !== saved)
        .map(cardFor);
    const write = async (next: boolean) => {
        for (const card of cards)
            await react(card, next ? "save" : "unsave", true);
    };
    await write(saved);
    // 没写成的已经由 react 说明并还原，不再算一步
    if (!cards.length || cards.some((card) => isSaved(card) !== saved)) return;
    did({
        key: "library:saved",
        label: (saved ? s.keptDone : s.unkeptDone)(
            cards.length,
            titleOf(entries[0]),
        ),
        undo: () => write(!saved),
        redo: () => write(saved),
    });
}
