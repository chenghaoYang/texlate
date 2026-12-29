// 选了、这次回答却没用上的论文：已经从库里删掉，或者没取到摘要。少看了几篇要写明，
// 不然读起来像是都看过了。

import type { AskTurn, PaperCard } from "../../api/client";
import { currentLang } from "../../i18n";
import { shortOf } from "../papers";
import { bareCard, isOutside } from "./library";
import { s } from "./strings";

/** 每种原因写一句 */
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
