// 一篇还没有翻译的论文，目前知道些什么。编号从 arXiv 查，文件在浏览器里读。

import { api, type ArxivPaper, type PaperCard } from "../api/client";

export interface Face {
    title: string;
    authors: string[];
    /** 发表日期，2026-10 或 2026-10-03 */
    published: string;
    pages?: number;
    abstract: string;
    category: string;
    version?: number;
    /** 首页图，本机的 PDF 和 EPUB 才有 */
    cover: string;
}

/** 一篇的编号，和来的地方已经写着的题目、作者 */
export interface Known {
    arxivId: string;
    face?: Pick<Face, "title" | "authors" | "published">;
}

/** 从一个文件里读到的 */
export type Found = Partial<Omit<Face, "cover">> & {
    /** 印在 PDF 页边，或写在译文包的清单里 */
    arxivId?: string;
    /** 别人分享的译文包 */
    shared?: boolean;
    /** 首页图。窗口被挡住时要等露面才画得完，不耽误别的 */
    cover?: Promise<string>;
};

export const blankFace = (title = ""): Face => ({
    title,
    authors: [],
    published: "",
    abstract: "",
    category: "",
    cover: "",
});

type Papers = Record<string, ArxivPaper>;

/** 这次打开应用后问过的编号，输入框里认过一次，放到台上就不用再问 */
const asked = new Map<string, Promise<ArxivPaper | undefined>>();
/** 正要一起问的几篇 */
let round: { ids: string[]; papers: Promise<Papers> } | undefined;

function openRound() {
    const ids: string[] = [];
    const papers = Promise.resolve()
        .then(() => {
            round = undefined;
            return api.arxivPapers(ids);
        })
        .then(
            (answer): Papers => answer.papers,
            (): Papers => ({}),
        );
    return { ids, papers };
}

/**
 * 没有查到或没连上时为空。同一刻要问的合成一次请求：服务端每三秒才能问一次 arXiv，
 * 分开问要排队。
 */
export function lookUp(arxivId: string): Promise<ArxivPaper | undefined> {
    const before = asked.get(arxivId);
    if (before) return before;
    round ??= openRound();
    round.ids.push(arxivId);
    const answer = round.papers.then((papers) => papers[arxivId]);
    asked.set(arxivId, answer);
    void answer.then((paper) => paper || asked.delete(arxivId));
    return answer;
}

export const faceOfArxiv = (paper: ArxivPaper): Omit<Face, "cover"> => ({
    title: paper.title,
    authors: paper.authors ?? [],
    published: paper.published ?? "",
    pages: paper.pages ?? undefined,
    abstract: paper.abstract ?? "",
    category: paper.category ?? "",
    version: paper.version ?? undefined,
});

/** 名片上的摘要可能是译文，首页上印的是原文，因此不带过来 */
export const knownOf = (card: PaperCard): Known => ({
    arxivId: card.arxiv_id,
    face: {
        title: card.title,
        authors: card.authors,
        published: card.published.slice(0, 10),
    },
});
