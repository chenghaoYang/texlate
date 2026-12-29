// 筛选：几种状态之间是「或」，其余条件之间是「且」，再与搜索词、分组同时成立。

import type { LibrarySection } from "../api/client";
import { matchesPaper, searchText, searchWords } from "../library";
import { stateOf, type Entry, type State } from "./entries";

export const STATES = [
    "reading",
    "unread",
    "finished",
    "active",
    "failed",
] as const;
export const MARKS = ["saved", "editions", "review"] as const;
export type Tag = (typeof STATES)[number] | (typeof MARKS)[number];

const isState = (tag: Tag): tag is (typeof STATES)[number] =>
    (STATES as readonly Tag[]).includes(tag);

export function hasTag(
    entry: Entry,
    tag: Tag,
    isSaved: (entry: Entry) => boolean,
): boolean {
    if (tag === "saved") return isSaved(entry);
    if (tag === "editions") return entry.editions.length > 1;
    if (tag === "review") return !!entry.paper?.suggestion;
    const state: State = stateOf(entry);
    return (state === "file" ? "unread" : state) === tag;
}

export function passes(
    entry: Entry,
    tags: ReadonlySet<Tag>,
    isSaved: (entry: Entry) => boolean,
): boolean {
    const all = [...tags];
    const states = all.filter(isState);
    const hit = (tag: Tag) => hasTag(entry, tag, isSaved);
    return (
        (!states.length || states.some(hit)) &&
        all.filter((tag) => !isState(tag)).every(hit)
    );
}

/** 一篇论文里能搜到的全部文字：译名、分组、关键词、要点、摘要与章节 */
export const textOf = ({ paper }: Entry, group = ""): string =>
    !paper
        ? group
        : [
              group,
              paper.title_zh,
              ...paper.keywords,
              paper.takeaway,
              paper.summary,
              paper.abstract,
              paper.abstract_original,
              ...paper.sections.map((s) => `${s.title} ${s.original}`),
          ].join(" ");

/** 任一译本符合就算这篇符合，因此按模型名也能搜到 */
export const matchesText = (
    entry: Entry,
    words: string[],
    text: string,
): boolean =>
    entry.editions.some((task) =>
        matchesPaper(task, words, `${task.target_lang ?? ""} ${text}`),
    );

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
