// 今日里的叫法：论文自己起的短名，如 LiteFrame，没有时用故事里对它的叫法；
// 题目里哪一段是名字；后面的提问框怎么写。

import type { PaperCard, Story } from "../../api/client";
import { shortName } from "../../blocks/context";
import { visualLength } from "../../paper/gist";
import { s } from "./strings";

/** 论文自己起的短名；没有时为空 */
export const nickOf = (paper: PaperCard): string => {
    const name = shortName(paper);
    return paper.title.startsWith(name) && name !== paper.title ? name : "";
};

/** 比这更长的是一句话，不是名字 */
const NAME = 12;

/** 脉络那一块按先后列出的论文：哪一篇，怎么叫它 */
const steps = (story: Story) =>
    story.blocks.flatMap((block) =>
        block.type === "timeline" ? block.items : [],
    );

/** 题目里没有短名的（如 SPIN），用故事里对它的叫法 */
export function namesIn(story: Story): (paper: PaperCard) => string {
    const called = new Map(
        steps(story).map(({ paper, title }) => [paper, title]),
    );
    return (paper) => {
        const name = called.get(paper.key) ?? "";
        return nickOf(paper) || (visualLength(name) <= NAME ? name : "");
    };
}

/** 一条脉络里挂出来的几篇：从头到尾均匀地挑，两头总在 */
export function strung(
    story: Story,
    papers: readonly PaperCard[],
    room: number,
): PaperCard[] {
    const told = new Set(steps(story).map(({ paper }) => paper));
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
    const [, name, rest = ""] = /^([^：:]+)(?:[：:]\s*(.+))?$/.exec(title)!;
    return papers.some((paper) => nickOf(paper) === name)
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

/** 讲的是一个问题、一篇论文还是几篇 */
const ABOUT: Record<Story["format"], keyof typeof s.askMore> = {
    question: "question",
    cover: "paper",
    number: "paper",
    primer: "paper",
    thread: "papers",
    versus: "papers",
    gap: "papers",
};
export const askLabel = ({ format }: Story): string => s.askMore[ABOUT[format]];
