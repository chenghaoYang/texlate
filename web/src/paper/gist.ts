// 一篇论文先用一句话说清做了什么，再接着往下写。

import type { PaperCard } from "../api/client";
import { tidySpaces } from "../text/typeset";

const HAN = /\p{Script=Han}/u;

/** 「本文提出……」「We introduce ……」 */
const CLAIM =
    /(?:本文|本工作|该文|该研究|本研究|我们|作者|论文)[^。；]{0,18}?(?:提出|介绍|引入|设计|构建|发布|推出|给出|开发|证明|发现|研究)|\b(?:we|this (?:paper|work|report|article|study))\b[^.;]{0,60}?\b(?:propose|introduce|present|develop|design|release|build|describe|show|prove|find|study|investigate)/i;

function sentences(text: string): string[] {
    // ss=standard：et al.、e.g. 之后不断句
    const locale = HAN.test(text) ? "zh" : "en-u-ss-standard";
    const parts = new Intl.Segmenter(locale, { granularity: "sentence" });
    return Array.from(parts.segment(text), ({ segment }) => segment);
}

export const firstSentence = (text: string): string =>
    sentences(text)[0]?.trim() ?? "";

/**
 * 说自己做了什么的那句，找不到就取第一句。rest 是还没说的：那句在开头时接着往下，
 * 在中间时给出全文，免得缺一句读不通。
 */
export function claimOf(text: string): { line: string; rest: string } {
    const all = text.replace(/\s+/g, " ").trim();
    const list = sentences(all);
    const at = Math.max(
        0,
        list.findIndex((one) => CLAIM.test(one)),
    );
    const line = list[at] ?? "";
    return {
        line: line.trim(),
        rest: at ? all : all.slice(line.length).trim(),
    };
}

/** 这么短就当成一句话，不再拆开。汉字算 1，字母算半个 */
const BRIEF = 90;

export const visualLength = (text: string): number =>
    [...text].reduce((sum, char) => sum + (HAN.test(char) ? 1 : 0.5), 0);

/**
 * lead 是一句话贡献：精读写了就用精读的，没有就从概括或摘要里挑。
 * rest 接着它往下写。
 */
export function gistOf({ summary, abstract }: PaperCard): {
    lead: string;
    rest: string;
} {
    const text = tidySpaces(summary || abstract).trim();
    if (summary && visualLength(text) <= BRIEF)
        return { lead: text, rest: tidySpaces(abstract).trim() };
    const { line, rest } = claimOf(text);
    return { lead: line, rest };
}
