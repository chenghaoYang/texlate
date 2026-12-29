// 今日里的叫法：题目里哪一段是论文的名字，一条脉络挂出哪几篇，后面的提问框怎么写。

import type { PaperCard, Story } from "../../api/client";
import { currentLang } from "../../i18n";
import { shortOf } from "../papers";
import { s } from "./strings";

/** 一条脉络里挂出来的几篇：从头到尾均匀地挑，两头总在 */
export function strung(
    story: Story,
    papers: readonly PaperCard[],
    room: number,
): PaperCard[] {
    /** 脉络那一块讲到的 */
    const told = new Set(
        story.blocks.flatMap((block) =>
            block.type === "timeline"
                ? block.items.map(({ paper }) => paper)
                : [],
        ),
    );
    const line = papers
        .filter(({ key }) => !told.size || told.has(key))
        .toSorted((a, b) => a.published.localeCompare(b.published));
    if (line.length <= room) return line;
    return Array.from(
        { length: room },
        (_, i) => line[Math.round((i * (line.length - 1)) / (room - 1))],
    );
}

/** 「LiteFrame：高效视觉编码器…」拆成名字和后面的话；开头不是论文的名字时不拆 */
export function splitName(
    title: string,
    papers: readonly PaperCard[],
): { name: string; rest: string } | undefined {
    const [, name, rest = ""] =
        /^([^：:]+)(?:[：:]\s*(.*))?$/s.exec(title) ?? [];
    return papers.some(({ nick }) => nick === name)
        ? { name, rest }
        : undefined;
}

/** 大字号的西文平均每个字母占字号的几成 */
const LETTER = 0.62;

/** 题目里最长的词有几个字号那么宽。栏再窄，字号也要让它在一行里放得下 */
export const longestWord = (title: string): number =>
    LETTER *
    Math.max(
        1,
        ...(title.match(/[\p{Script=Latin}\p{Nd}.-]+/gu) ?? []).map(
            (word) => word.length,
        ),
    );

/** 只讲一篇论文的几种故事 */
const SINGLE: readonly Story["format"][] = ["cover", "number", "primer"];

/** 提问框和右键菜单里的“继续问”。讲一篇论文的写出它叫什么，借用题目的加引号 */
export function askLabel(
    { format }: Story,
    [first]: readonly PaperCard[],
): string {
    if (format === "question") return s.askMore.question;
    if (!first || !SINGLE.includes(format)) return s.askMore.papers;
    const name = first.nick || `“${shortOf(first, currentLang() === "zh")}”`;
    return s.askMore.paper(name);
}
