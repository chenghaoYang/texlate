// 回答里少了什么：选了却没用上的论文，去掉了的几处。都要写明，不然读起来像是齐全的。

import type { AskTurn, PaperCard } from "../../api/client";
import { currentLang } from "../../i18n";
import { shortOf } from "../papers";
import { bareCard, isOutside } from "./library";
import { s } from "./strings";

/** 没用上的论文：已经从库里删掉，或者没取到摘要。每种原因写一句 */
export function unused(
    { missing }: AskTurn,
    papers: Record<string, PaperCard>,
): string[] {
    const zh = currentLang() === "zh";
    const names = (keys: string[]) =>
        keys.flatMap((key) => {
            const paper = papers[key] ?? (isOutside(key) && bareCard(key));
            return paper ? shortOf(paper, zh) : [];
        });
    const away = missing.filter(isOutside);
    const gone = missing.filter((key) => !isOutside(key));
    return [
        ...(gone.length ? [s.gone(names(gone), gone.length)] : []),
        ...(away.length ? [s.unfetched(names(away))] : []),
    ];
}

/** 没通过核对去掉的，和助手写得不合格式、读不出来的 */
export const lost = ({ dropped, garbled }: AskTurn): string[] => [
    ...(dropped ? [s.dropped(dropped)] : []),
    ...(garbled ? [s.garbled(garbled)] : []),
];
