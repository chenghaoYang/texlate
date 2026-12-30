// 筛选：几种状态之间是「或」，其余条件之间是「且」，再与搜索词、分组同时成立。

import { unwrap } from "solid-js/store";
import type { LibrarySection, PaperCard } from "../api/client";
import { hasWords, searchText, searchWords, taskText } from "../library";
import type { Entry, Item, State } from "./entries";

export const STATES = [
    "reading",
    "unread",
    "finished",
    "active",
    "failed",
] as const;
export const MARKS = ["saved", "editions"] as const;
export type Tag = (typeof STATES)[number] | (typeof MARKS)[number];

/** 一篇满足哪几个条件；还没收进来的没有状态 */
export const tagsOf = (
    { editions }: Item,
    state: State | undefined,
    saved: boolean,
): Tag[] => [
    ...(state ? [state === "file" ? ("unread" as const) : state] : []),
    ...(saved ? (["saved"] as const) : []),
    ...(editions && editions.length > 1 ? (["editions"] as const) : []),
];

export function passes(own: readonly Tag[], wanted: ReadonlySet<Tag>): boolean {
    const states = STATES.filter((tag) => wanted.has(tag));
    return (
        (!states.length || states.some((tag) => own.includes(tag))) &&
        MARKS.every((tag) => !wanted.has(tag) || own.includes(tag))
    );
}

/**
 * 一篇论文里能搜到的全部文字：译名、分组、关键词、要点、摘要与章节。论文的内容有变时
 * 换的是整个对象，所以直接读原件，不必逐个字段登记。
 */
export function textOf({ paper }: Entry, group = ""): string {
    if (!paper) return group;
    const about = unwrap(paper);
    return [
        group,
        about.title_zh,
        ...about.keywords,
        about.takeaway,
        about.summary,
        about.abstract,
        about.abstract_original,
        ...about.sections.map((s) => `${s.title} ${s.original}`),
    ].join(" ");
}

/** 每个译本各有一份能搜的文字，译名、摘要这些是共有的 text */
export const textsOf = (entry: Entry, text: string): string[] =>
    entry.editions.map((task) =>
        taskText(task, `${task.target_lang ?? ""} ${text}`),
    );

/** 还没收进来的，名片上的字都能搜 */
export const cardText = (card: PaperCard): string =>
    searchText(
        [
            card.title,
            card.title_zh,
            card.arxiv_id,
            ...card.authors,
            ...card.topics,
            card.summary,
            card.abstract,
        ].join(" "),
    );

/** 任一译本符合就算这篇符合，因此按模型名也能搜到 */
export const matchesText = (
    entry: Entry,
    words: string[],
    text: string,
): boolean => textsOf(entry, text).some((one) => hasWords(one, words));

/** 标题里含有全部搜索词的章节 */
export function findSections(
    sections: readonly LibrarySection[],
    query: string,
): LibrarySection[] {
    const words = searchWords(query);
    return sections.filter((section) => {
        const text = searchText(`${section.original} ${section.title}`);
        return words.every((word) => text.includes(word));
    });
}
