// 论文库里的「稍后读」。清单与今日、榜单共用一份：那边存的是 arXiv 论文，
// 这边是任务，因此按论文而不是按键来认。

import { isSaved, savedCard, send, type Named } from "../explore/papers";
import { perform } from "../stores/undo";
import { cardOf } from "./card";
import { titleOf, type Entry } from "./entries";
import { s } from "./strings";

/** 清单里存的可能是任何一个译本 */
const namesOf = ({ editions }: Entry): Named[] =>
    editions.map((task) => ({
        key: `task:${task.task_id}`,
        arxiv_id: task.arxiv_id ?? "",
    }));

export const isKept = (entry: Entry): boolean => namesOf(entry).some(isSaved);

/** 加入或移出稍后读，几篇合成一步，可以一起撤销 */
export async function keep(
    entries: readonly Entry[],
    saved: boolean,
): Promise<void> {
    const changing = entries.filter((entry) => isKept(entry) !== saved);
    if (!changing.length) return;
    const cards = changing.map(
        (entry) =>
            namesOf(entry).map(savedCard).find(Boolean) ?? cardOf(entry),
    );
    const write = (next: boolean) => send(cards, next ? "save" : "unsave");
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
