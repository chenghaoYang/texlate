// 一篇还没有翻译的论文，目前知道些什么。编号去 arXiv 查（paper/record），文件在浏览器里读。

import type { ArxivPaper, PaperCard } from "../api/client";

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
