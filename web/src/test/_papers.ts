import type { PaperCard } from "../api/client";

/** 一张论文名片；题目就用键，其余从略 */
export const card = (
    key: string,
    over: Partial<PaperCard> = {},
): PaperCard => ({
    key,
    task_id: "",
    arxiv_id: "",
    title: key,
    title_zh: "",
    nick: "",
    short: key,
    short_zh: key,
    summary: "",
    abstract: "",
    published: "",
    image: "",
    art: { motif: "field", hue: 255, seed: 1 },
    topics: [],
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
    ...over,
});
