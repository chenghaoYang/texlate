// @vitest-environment jsdom
// 回答引用了哪几篇、哪几页。
import { expect, it } from "vitest";
import type { Block, Cite } from "../api/client";
import { sourcesOf } from "../explore/ask/Sources";
import { card } from "./_papers";

const cite = (paper: string, page: number | null, found = true): Cite => ({
    paper,
    page,
    quote: `${paper} ${page}`,
    found,
    numbers: false,
    said: [],
});
const prose = (...cites: Cite[]): Block => ({ type: "prose", text: "", cites });
const papers = { 甲: card("甲"), 乙: card("乙") };

it("按第一次引用的先后列出论文，同一页归在一起，页码从小到大", () => {
    const sources = sourcesOf(
        [
            prose(cite("乙", 9), cite("甲", 4)),
            prose(cite("乙", 2), cite("乙", 9)),
        ],
        { papers },
    );
    expect(
        sources.map(({ paper, pages }) => [
            paper.key,
            pages.map((cites) => [cites[0].page, cites.length]),
        ]),
    ).toEqual([
        [
            "乙",
            [
                [2, 1],
                [9, 2],
            ],
        ],
        ["甲", [[4, 1]]],
    ]);
});

it("没对上原文的不算来源，没有名片的论文也不列", () => {
    expect(
        sourcesOf([prose(cite("甲", 1, false), cite("丙", 1))], { papers }),
    ).toEqual([]);
});

it("在摘要里的排在有页码的前面", () => {
    const [{ pages }] = sourcesOf([prose(cite("甲", 3), cite("甲", null))], {
        papers,
    });
    expect(pages.map(([first]) => first.page)).toEqual([null, 3]);
});
