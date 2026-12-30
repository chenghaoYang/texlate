// 整段提问写成 Markdown，供「复制全文」：问题作标题，正文带着出处，最后列出引用的论文。

import type { AskTurn } from "../../api/client";
import type { BlockContext } from "../../blocks/BlockView";
import { placeOf } from "../../blocks/context";
import { linked, markdownOf } from "../../blocks/markdown";
import { isOutside } from "./library";
import { isHalted } from "./session";
import { sourcesOf } from "./Sources";
import { s } from "./strings";
import { unused } from "./unused";

export function transcript(
    turns: readonly AskTurn[],
    context: BlockContext,
): string {
    const sources = sourcesOf(
        turns.flatMap(({ blocks }) => blocks),
        context,
    );
    return [
        ...turns.flatMap((turn, i) => [
            `${i ? "##" : "#"} ${turn.question.replace(/\s+/g, " ")}`,
            ...unused(turn, context.papers),
            markdownOf(turn.blocks, context),
            isHalted(turn) && s.unfinished,
            turn.dropped && s.dropped(turn.dropped),
        ]),
        sources.length && `## ${s.sources}`,
        sources
            .map(({ paper, pages }) =>
                s.cited(linked(context, paper.key), [
                    ...pages.map(([cite]) => placeOf(cite)),
                    ...(isOutside(paper.key) ? [s.unread] : []),
                ]),
            )
            .join("\n"),
    ]
        .filter(Boolean)
        .join("\n\n");
}
