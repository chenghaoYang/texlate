// 今天的书架上，哪几篇是因为某个方向才来的。推荐理由提到了这个方向里的论文就算；
// 还没有论文的方向，理由里写着它的名字。

import type { Edition, PaperCard } from "../../api/client";
import { isHidden } from "../papers";
import { nameOf, type Direction } from "./directions";

export function broughtBy(direction: Direction, edition: Edition): PaperCard[] {
    const own = new Set(direction.papers);
    const due = ({ reasons: [reason] }: PaperCard) =>
        !!reason &&
        (own.size
            ? reason.papers.some((key) => own.has(key))
            : reason.text.includes(nameOf(direction)));
    const keys = new Set(edition.shelves.flatMap(({ papers }) => papers));
    return [...keys]
        .flatMap((key) => edition.papers[key] ?? [])
        .filter((paper) => due(paper) && !isHidden(paper));
}
