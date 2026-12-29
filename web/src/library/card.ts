// 论文库的一项转成全站通用的论文卡，速览、稍后读、提问与拖放都用它。

import type { PaperCard } from "../api/client";
import { paperLabel } from "../library";
import { isDocKind } from "../taskFiles";
import { publishedOf, type Entry } from "./entries";
import { hueOf } from "./shelf";

/** 首页图的地址；还没有译稿，或译的是 Word、EPUB 时没有 */
export function coverOf({ task }: Entry): string {
    return task.published_rev && !isDocKind(task.kind)
        ? `/api/task/${encodeURIComponent(task.task_id)}/cover?rev=${task.published_rev}`
        : "";
}

export function cardOf(entry: Entry): PaperCard {
    const { task, paper } = entry;
    return {
        key: `task:${task.task_id}`,
        task_id: task.task_id,
        arxiv_id: task.arxiv_id ?? "",
        title: paperLabel(task),
        title_zh: paper?.title_zh ?? "",
        nick: paper?.nick ?? "",
        short: paper?.short || paperLabel(task),
        short_zh: paper?.short_zh || paperLabel(task),
        summary: paper?.takeaway || paper?.summary || "",
        abstract: paper?.abstract || paper?.abstract_original || "",
        published: publishedOf(task),
        image: coverOf(entry),
        art: {
            motif: "field",
            hue: hueOf(paper?.group_id) ?? 255,
            seed: Number.parseInt(task.task_id.slice(-6), 16) || 0,
        },
        topics: paper?.keywords ?? [],
        authors: [],
        reasons: [],
        org: "",
        match: 0,
        citations: null,
        likes: null,
        stars: null,
        views: null,
        saved: false,
        seen: true,
    };
}
