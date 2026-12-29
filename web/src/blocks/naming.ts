// 论文怎么称呼，以及一段文字提到的是哪一篇。

import type { PaperCard } from "../api/client";
import { titleOf } from "../explore/papers";
import { currentLang } from "../i18n";

const NICK_MAX = 24;

/** 题目冒号前的那一截；没有冒号时是整个题目 */
const headOf = (title: string) => title.split(/[:：]/)[0].trim() || title;

/** 冒号前的方法名，如「LiteFrame: Efficient…」里的 LiteFrame；太长的不算名字 */
function nickOf(title: string): string {
    const head = headOf(title);
    return head !== title &&
        head.length <= NICK_MAX &&
        head.split(/\s+/).length <= 4
        ? head
        : "";
}

/** 论文短名：冒号前的方法名，没有就用题目的前半截 */
export const shortName = (paper: PaperCard): string =>
    nickOf(paper.title) || headOf(titleOf(paper, currentLang() === "zh"));

/** 中文题名写进句子时常常只写开头几个字 */
const OPENING = 8;
/** 题目开头的专名，如 Image-First、DeepSeek-R1：带连字符、数字，或者词中有大写 */
const PROPER =
    /^(?=\S*(?:\p{L}-|\d|\p{Ll}\p{Lu}))[\p{L}\p{N}][\p{L}\p{N}.+-]{3,}/u;

const patterns = new WeakMap<PaperCard, RegExp>();

/** 一篇论文在文字里可能的写法；SPIN 不算出现在 spinning 里 */
function patternOf(paper: PaperCard): RegExp {
    let found = patterns.get(paper);
    if (!found) {
        const zh = paper.title_zh ? headOf(paper.title_zh) : "";
        const names = [
            nickOf(paper.title),
            headOf(paper.title),
            PROPER.exec(paper.title)?.[0] ?? "",
            zh.slice(0, OPENING),
        ]
            .filter((name) => name.length > 1)
            .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
        const WEST = "[\\p{Script=Latin}\\p{N}]";
        found = new RegExp(
            `(?<!${WEST})(?:${names.join("|")})(?!${WEST})`,
            "iu",
        );
        patterns.set(paper, found);
    }
    return found;
}

/** 这段文字说没说清讲的是哪一篇：只提到它是 true，提到了别的是 false，谁也没提是空 */
export function identifies(
    text: string,
    key: string,
    papers: Readonly<Record<string, PaperCard>>,
): boolean | undefined {
    if (!text) return undefined;
    const named = Object.values(papers).filter((paper) =>
        patternOf(paper).test(text),
    );
    return named.length
        ? named.length === 1 && named[0].key === key
        : undefined;
}
