// 块的共用上下文：论文名片、短名，以及点开出处之后去哪里。

import { createContext, useContext } from "solid-js";
import type { Cite, PaperCard } from "../api/client";
import { peekPaper } from "../explore/papers";
import { navigate } from "../router";

/** 一处出处的位置；onCite 收到的和 active 传回的是同一种 */
export interface CiteTarget {
    paper: string;
    page: number | null;
    quote: string;
}

export interface BlockContext {
    /** 块内 paper 键对应的名片 */
    papers: Record<string, PaperCard>;
    /** 出处省略 paper 时所指的论文；单篇精读传当前论文 */
    current?: PaperCard;
    /** 点开出处：跳到原文页并高亮引文；缺省时打开阅读器对应页 */
    onCite?: (cite: CiteTarget) => void;
    /** 正在看的那处出处，对应的页码标签保持选中 */
    active?: CiteTarget;
}

const Scope = createContext<() => BlockContext>(() => ({ papers: {} }));
export const BlockScope = Scope.Provider;
export const useBlocks = (): (() => BlockContext) => useContext(Scope);

export const paperOf = (
    context: BlockContext,
    key: string,
): PaperCard | undefined =>
    key
        ? (context.papers[key] ??
          (context.current?.key === key ? context.current : undefined))
        : context.current;

const NICK_MAX = 24;

/** 论文短名：冒号前的方法名，没有就用第一作者的姓加年份 */
export function shortName(paper: PaperCard): string {
    const nick = /^([^:：]+)[:：]/.exec(paper.title)?.[1].trim();
    if (nick && nick.length <= NICK_MAX && nick.split(/\s+/).length <= 4)
        return nick;
    const family = paper.authors[0]?.trim().split(/\s+/).at(-1);
    const year = paper.published.slice(0, 4);
    return family ? [family, year].filter(Boolean).join(" ") : paper.title;
}

/** 页码标签上的字；只谈一篇论文时不必重复它的名字 */
export function citeLabel(context: BlockContext, cite: CiteTarget): string {
    const paper = paperOf(context, cite.paper);
    const only =
        !paper ||
        paper.key === context.current?.key ||
        Object.keys(context.papers).length < 2;
    const page = cite.page ? `p.${cite.page}` : "";
    return only ? page || "↗" : `${shortName(paper)} ${page}`.trim();
}

export const targetOf = (cite: Cite): CiteTarget => ({
    paper: cite.paper,
    page: cite.page,
    quote: cite.quote,
});

export const sameTarget = (a: CiteTarget, b?: CiteTarget): boolean =>
    !!b && a.paper === b.paper && a.page === b.page && a.quote === b.quote;

/** 点开出处。没有接管时，库内论文打开阅读器对应页，库外的先看速览 */
export function openCite(context: BlockContext, cite: Cite): void {
    const target = targetOf(cite);
    if (context.onCite) {
        context.onCite(target);
        return;
    }
    const paper = paperOf(context, cite.paper);
    if (!paper) return;
    if (paper.task_id)
        navigate({
            page: "reader",
            taskId: paper.task_id,
            originalPage: cite.page ?? undefined,
        });
    else peekPaper(paper);
}
