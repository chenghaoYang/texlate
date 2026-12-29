// 论文库接口的样例：只写与用例有关的字段，其余取空值。
import type { LibraryPaper, LibraryResponse } from "../api/client";

export type Group = LibraryResponse["groups"][number];

export const paper = (over: Partial<LibraryPaper> = {}): LibraryPaper => ({
    title_zh: "",
    abstract: "",
    abstract_original: "",
    sections: [],
    keywords: [],
    summary: "",
    enriched: false,
    takeaway: "",
    pages: 0,
    place: null,
    finished: false,
    group_id: null,
    decided: false,
    suggestion: null,
    ...over,
});

export const group = (
    id: string,
    name: string,
    hue: Group["hue"] = 255,
): Group => ({ id, name, hue });
