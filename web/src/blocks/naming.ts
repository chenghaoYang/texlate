// 一段文字说的是哪一篇论文；出处标签据此决定写不写它的名字。

import type { PaperCard } from "../api/client";

/** 题目开头的专名，如 Image-First、DeepSeek-R1：带连字符、数字，或者词中有大写 */
const PROPER =
    /^(?=\S*(?:\p{L}-|\d|\p{Ll}\p{Lu}))[\p{L}\p{N}][\p{L}\p{N}.+-]{3,}/u;
const WEST = "[\\p{Script=Latin}\\p{N}]";

/** 图和表里整个标签就是一个题名时，不必再加书名号 */
export const bare = (label: string): string =>
    label.replace(/^《([^《》]+)》$/, "$1");

const patterns = new WeakMap<PaperCard, RegExp>();

/** 一篇论文在文字里可能的写法；SPIN 不算出现在 spinning 里 */
function patternOf(paper: PaperCard): RegExp {
    let found = patterns.get(paper);
    if (!found) {
        const { nick, short, short_zh, title } = paper;
        const names = [nick, short, short_zh, title, PROPER.exec(title)?.[0]]
            .filter((name) => name && name.length > 1)
            .map((name) => name!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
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
