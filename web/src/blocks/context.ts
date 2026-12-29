// 块的共用上下文：论文名片、短名，以及点开出处之后去哪里。

import { createContext, useContext } from "solid-js";
import type { Block, Cite, PaperCard } from "../api/client";
import { peekPaper } from "../explore/papers";
import { navigate } from "../router";
import { s } from "./strings";

/** 一处出处的位置；onCite 收到的和 active 传回的是同一种 */
export interface CiteTarget {
    paper: string;
    page: number | null;
    quote: string;
}

/** 图上的一项，如一根柱子、一个格子：它在哪张图里、是谁、数值多少 */
export interface Picked {
    title: string;
    name: string;
    value: string;
}

export interface BlockContext {
    /** 块内 paper 键对应的名片 */
    papers: Record<string, PaperCard>;
    /** 出处省略 paper 时所指的论文；单篇精读传当前论文 */
    current?: PaperCard;
    /**
     * 点开出处：跳到原文页并高亮引文；缺省时打开阅读器对应页。
     * 一个标签可能并了同一页的几句引文，其余的在 also 里，没有就是空的。
     */
    onCite?: (cite: CiteTarget, also: CiteTarget[]) => void;
    /**
     * 眼前看不见原文的页面，点出处先把原句的卡片留在旁边，
     * 卡片里写着这几个字的按钮才真的过去。
     */
    citeAction?: string;
    /** 正在看的那处出处，对应的页码标签保持选中 */
    active?: CiteTarget;
    /** 点了图上的一项；提问页据此接着问 */
    onPick?: (item: Picked) => void;
    /** 正在别处看的那篇论文的键，它的页码标签都亮起来 */
    lit?: string;
    /** 指着哪一处出处；移开时为空 */
    onPoint?: (cite?: CiteTarget) => void;
}

/** 一块之内看到的上下文 */
export interface BlockSurroundings extends BlockContext {
    /** 要带上论文名字的出处；其余的只写页码。只谈一篇论文的页面不必给 */
    named?: ReadonlySet<Cite>;
}

const Scope = createContext<() => BlockSurroundings>(() => ({ papers: {} }));
export const BlockScope = Scope.Provider;
export const useBlocks = (): (() => BlockSurroundings) => useContext(Scope);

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

/** 只谈一篇论文时不必写它的名字 */
const alone = (context: BlockContext, paper: PaperCard) =>
    paper.key === context.current?.key ||
    Object.keys(context.papers).length < 2;

/** 出处标签上的字：页码，前面按需带上论文的名字 */
export function citeLabel(
    context: BlockContext,
    cite: CiteTarget,
    named: boolean,
): string {
    const paper = paperOf(context, cite.paper);
    const place = cite.page ? s.page(cite.page) : s.abstract;
    return named && paper && !alone(context, paper)
        ? `${shortName(paper)} ${place}`
        : place;
}

/** 一块里的全部出处，按出现的先后 */
export const citesIn = (value: unknown): Cite[] =>
    !value || typeof value !== "object"
        ? []
        : "quote" in value && "found" in value
          ? [value as Cite]
          : Object.values(value).flatMap(citesIn);

/**
 * 一块里哪些出处要写论文的名字：都出自同一篇时只写第一处，出自几篇时处处都写。
 * 正文是连着读的，另按上文提到的是不是同一篇来定，见 Rich。
 */
export function introduced(block: Block): ReadonlySet<Cite> {
    const cites = citesIn(block).filter((cite) => cite.found);
    const several = cites.some((cite) => cite.paper !== cites[0].paper);
    return new Set(several ? cites : cites.slice(0, 1));
}

export const targetOf = (cite: Cite): CiteTarget => ({
    paper: cite.paper,
    page: cite.page,
    quote: cite.quote,
});

export const sameTarget = (a: CiteTarget, b?: CiteTarget): boolean =>
    !!b && a.paper === b.paper && a.page === b.page && a.quote === b.quote;

/** 点开出处。没有接管时，库内论文打开阅读器对应页，库外的先看速览 */
export function openCite(context: BlockContext, cites: readonly Cite[]): void {
    const [target, ...also] = cites.map(targetOf);
    if (context.onCite) {
        context.onCite(target, also);
        return;
    }
    const paper = paperOf(context, target.paper);
    if (!paper) return;
    if (paper.task_id)
        navigate({
            page: "reader",
            taskId: paper.task_id,
            originalPage: target.page ?? undefined,
        });
    else peekPaper(paper);
}
