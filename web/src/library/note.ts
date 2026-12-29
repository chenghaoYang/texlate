// 封面与列表里的那一行说明：发表年月和页数，前面只加需要留意的状态。

import { publishedOf, stateOf, type Entry } from "./entries";
import { percentOf, stepOf, troubleOf } from "./progress";
import { month, s } from "./strings";

export const DOT = " · ";

export const readPercent = (entry: Entry): number =>
    Math.max(1, Math.round((entry.paper?.place?.fraction ?? 0) * 100));

/** 读到第几页；第一次打开前不知道总页数 */
export function pageOf({ paper }: Entry): string {
    const at = paper?.place?.page;
    return at && paper.pages ? s.pageOf(at, paper.pages) : "";
}

/** 读到哪里，一句话：有章节名就写章节名。读了多少由旁边的细线表达 */
export function placeOf(entry: Entry): string {
    const place = entry.paper?.place;
    if (place?.section) return place.section;
    return place ? s.page(place.page) : s.progress(readPercent(entry));
}

/** 需要留意的状态：正在翻译、没有译成、只译了一部分，或只能下载。没有就为空 */
export function alertOf(entry: Entry): string {
    const { task } = entry;
    const state = stateOf(entry);
    if (state === "active")
        return task.status === "queued"
            ? s.queued
            : s.translating(percentOf(task));
    return troubleOf(task)?.short ?? (state === "file" ? s.fileOnly : "");
}

/** 封面下的一行。排队已经写在封面的校样上，不再说一遍 */
export function noteOf(entry: Entry): string {
    const { task, paper } = entry;
    const when = publishedOf(task);
    return [
        task.status !== "queued" && alertOf(entry),
        when && month(when),
        !!paper?.pages && s.pages(paper.pages),
    ]
        .filter(Boolean)
        .join(DOT);
}

/** 读了多少：未读、读到百分之几，或已读 */
export function readingOf(entry: Entry): string {
    const state = stateOf(entry);
    if (state === "reading") return s.progress(readPercent(entry));
    return state === "unread" || state === "finished" ? s.tags[state] : "";
}

/** 读屏念出的整句 */
export function spokenOf(entry: Entry, title: string, group = ""): string {
    const { task, editions } = entry;
    const state = stateOf(entry);
    return [
        title,
        group,
        editions.length > 1 && s.editions(editions.length),
        state === "active" ? stepOf(task) : alertOf(entry),
        state === "failed" && troubleOf(task)?.text,
        readingOf(entry),
    ]
        .filter(Boolean)
        .join(s.of);
}
