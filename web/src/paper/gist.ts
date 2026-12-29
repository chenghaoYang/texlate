// 一篇论文先用一句话说清做了什么，再接着往下写。

import type { PaperCard } from "../api/client";
import { currentLang } from "../i18n";
import { tidySpaces } from "../text/typeset";

/** 这么短就当成一句话，不再拆开。汉字算 1，字母算半个 */
const BRIEF = 90;

const widthOf = (text: string) =>
    [...text].reduce(
        (sum, char) => sum + (/\p{Script=Han}/u.test(char) ? 1 : 0.5),
        0,
    );

let sentences: Intl.Segmenter | undefined;
/** 第一句，和它后面的部分 */
export function firstSentence(text: string): [string, string] {
    sentences ??= new Intl.Segmenter(currentLang(), {
        granularity: "sentence",
    });
    const [first] = sentences.segment(text);
    return first
        ? [first.segment.trim(), text.slice(first.segment.length).trim()]
        : ["", ""];
}

/**
 * lead 是一句话贡献：精读写了就用精读的，没有就取概括或摘要的第一句。
 * rest 接着它往下写，不重复已经说过的话。
 */
export function gistOf({ summary, abstract }: PaperCard): {
    lead: string;
    rest: string;
} {
    const text = tidySpaces(summary || abstract).trim();
    if (summary && widthOf(text) <= BRIEF)
        return { lead: text, rest: tidySpaces(abstract).trim() };
    const [lead, rest] = firstSentence(text);
    return { lead, rest };
}
