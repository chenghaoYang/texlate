// 一篇还没有翻译的论文，目前知道些什么。编号从 arXiv 查，文件在浏览器里读。

import { api, type ArxivPaper } from "../api/client";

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

/** 从一个文件里读到的；PDF 上印着 arXiv 编号时一并带出 */
export type Found = Partial<Face> & { arxivId?: string };

export const blankFace = (title = ""): Face => ({
    title,
    authors: [],
    published: "",
    abstract: "",
    category: "",
    cover: "",
});

/** 这次打开应用后问过的编号，输入框里认过一次，放到台上就不用再问 */
const asked = new Map<string, Promise<ArxivPaper>>();

export function lookUp(arxivId: string): Promise<ArxivPaper> {
    const before = asked.get(arxivId);
    if (before) return before;
    const answer = api.arxivPaper(arxivId);
    asked.set(arxivId, answer);
    answer.catch(() => asked.delete(arxivId));
    return answer;
}

export const faceOfArxiv = (paper: ArxivPaper): Face => ({
    title: paper.title,
    authors: paper.authors ?? [],
    published: paper.published ?? "",
    pages: paper.pages ?? undefined,
    abstract: paper.abstract ?? "",
    category: paper.category ?? "",
    version: paper.version ?? undefined,
    cover: "",
});
