// 封面与列表里的那一行说明：读到哪里、什么时候发表，或者卡在哪一步。

import { t } from "../i18n";
import { publishedOf, stateOf, type Entry } from "./entries";
import { briefOf, remainingOf, stepOf, troubleOf } from "./progress";
import { month, s } from "./strings";

export const DOT = " · ";
const line = (...parts: (string | false | undefined)[]): string =>
    parts.filter(Boolean).join(DOT);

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

/** 阅读状态，一两个词 */
export function statusOf(entry: Entry): string {
    const state = stateOf(entry);
    if (state === "active") return briefOf(entry.task);
    if (state === "failed") return troubleOf(entry.task)?.short ?? "";
    if (state === "reading") return s.progress(readPercent(entry));
    if (state === "file") return s.fileOnly;
    return s.tags[state];
}

/** 封面下的一行，宽度有限，先写最要紧的 */
export function noteOf(entry: Entry): string {
    const { task, paper, editions } = entry;
    const many = editions.length > 1 && s.editions(editions.length);
    const partly = task.status === "partial" && s.partly;
    const state = stateOf(entry);
    if (state === "reading") return placeOf(entry);
    const when = publishedOf(task);
    const from = when ? month(when) : t.kind[task.kind];
    if (state === "unread" || state === "finished")
        return line(
            state === "finished" && s.tags.finished,
            many,
            partly,
            from,
            state === "unread" && !!paper?.pages && s.pages(paper.pages),
        );
    // 步骤已经写在封面的校样上，这里只补封面没有的
    if (state === "active") return remainingOf(task) || from;
    if (state === "file") return line(t.kind[task.kind], s.fileOnly);
    return statusOf(entry);
}

/** 读屏念出的整句 */
export function spokenOf(entry: Entry, title: string, group = ""): string {
    const state = stateOf(entry);
    return [
        title,
        group,
        state === "active" ? stepOf(entry.task) : statusOf(entry),
        state === "failed" && troubleOf(entry.task)?.text,
    ]
        .filter(Boolean)
        .join(s.of);
}
