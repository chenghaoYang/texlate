// 封面与列表里的那一行说明：发表年月和页数，前面只加需要留意的状态。

import { monthOf, stateOf, type Entry, type Item } from "./entries";
import { percentOf, stepOf, troubleOf } from "./progress";
import { month, s } from "./strings";

export const DOT = " · ";

export const readPercent = ({ paper }: Item): number =>
    Math.max(1, Math.round((paper?.place?.fraction ?? 0) * 100));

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

/** 需要留意的状态：还没收入、正在翻译、没有译成、只译了一部分，或只能下载。没有就为空 */
export function alertOf(item: Item): string {
    if (!item.task) return s.outside;
    const { task } = item;
    const state = stateOf(item);
    if (state === "active")
        return task.status === "queued"
            ? s.queued
            : s.translating(percentOf(task));
    return troubleOf(task)?.short ?? (state === "file" ? s.fileOnly : "");
}

/** 封面下的一行。排队已经写在封面的校样上，不再说一遍 */
export function noteOf(item: Item): string {
    const { task, paper } = item;
    const when = monthOf(item);
    return [
        task?.status !== "queued" && alertOf(item),
        when && month(when),
        !!paper?.pages && s.pages(paper.pages),
    ]
        .filter(Boolean)
        .join(DOT);
}

/** 读了多少：未读、读到百分之几，或已读 */
export function readingOf(item: Item): string {
    const state = stateOf(item);
    if (state === "reading") return s.progress(readPercent(item));
    return state === "unread" || state === "finished" ? s.tags[state] : "";
}

/** 读屏念出的整句 */
export function spokenOf(item: Item, title: string, group = ""): string {
    if (!item.task) return [title, alertOf(item)].join(s.of);
    const { task, editions } = item;
    const state = stateOf(item);
    return [
        title,
        group,
        editions.length > 1 && s.editions(editions.length),
        state === "active" ? stepOf(task) : alertOf(item),
        state === "failed" && troubleOf(task)?.text,
        readingOf(item),
    ]
        .filter(Boolean)
        .join(s.of);
}
