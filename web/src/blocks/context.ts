// 块的共用上下文：论文名片、短名，以及点开出处之后去哪里。

import { createContext, useContext, type JSX } from "solid-js";
import type { Block, Cite, PaperCard } from "../api/client";
import { peekPaper, shortOf } from "../explore/papers";
import { currentLang } from "../i18n";
import { navigate } from "../router";
import { identifies } from "./naming";
import { s } from "./strings";

/** 文字里、标签上怎么称呼一篇论文 */
export const shortName = (paper: PaperCard): string =>
    shortOf(paper, currentLang() === "zh");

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
    /** 正文里围起来、标着名字的一段由页面自己来画；没有画法的照代码列出 */
    fenced?: Record<string, (props: { text: string }) => JSX.Element>;
}

/** 一块之内看到的上下文 */
export interface BlockSurroundings extends BlockContext {
    /** 要带上论文名字的出处；其余的只写页码。只谈一篇论文的页面不必给 */
    named?: ReadonlySet<Cite>;
    /** 图表里的数都出自这一篇，它的名字写在图下 */
    sole?: string;
    /** 整篇引用的论文不止一篇 */
    mixed?: boolean;
    /** 整篇只引用一篇、前面的块已经写过它的名字，这一块就只写页码 */
    plain?: boolean;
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

/** 这处出处的论文；只谈一篇论文时不必写它的名字，返回空 */
export function elsewhere(
    context: BlockContext,
    key: string,
): PaperCard | undefined {
    const paper = paperOf(context, key);
    return paper?.key === context.current?.key ||
        Object.keys(context.papers).length < 2
        ? undefined
        : paper;
}

/** 出处标签旁边已经写着什么；说清了是哪篇论文，标签就只写页码 */
export interface Naming {
    /** 旁边的几处字，如列名、组名、这一项自己；有一处说清就够了 */
    beside?: readonly string[];
    /** 这一列、这一项就是这篇论文 */
    of?: string;
    /** 旁边谁也没提时写不写；缺省时一块里按 introduced 来 */
    named?: boolean;
}

/** 只看旁边的字，看不看得出是哪一篇：看得出是 true，会当成别的一篇是 false */
function told(
    { papers }: BlockContext,
    key: string,
    { beside = [], of }: Naming,
): boolean | undefined {
    const said = beside.map((text) => identifies(text, key, papers));
    if (of === key || said.includes(true)) return true;
    return of || said.includes(false) ? false : undefined;
}

/** 在哪一页；只读到摘要的论文没有页码 */
export const placeOf = ({ page }: Cite): string =>
    page ? s.page(page) : s.abstract;

/** 出处标签上的字：页码，前面按需带上论文的名字；没在原文里找到的写明没找到 */
export function citeLabel(
    context: BlockSurroundings,
    cite: Cite,
    naming: Naming,
): { name: string; place: string } {
    if (!cite.found) return { name: "", place: s.missing };
    const known =
        told(context, cite.paper, naming) ??
        (context.plain || !(naming.named ?? context.named?.has(cite)));
    const paper = known ? undefined : elsewhere(context, cite.paper);
    return {
        name: paper ? shortName(paper) : "",
        place: placeOf(cite),
    };
}

/** 一块里的全部出处，按出现的先后 */
export const citesIn = (value: unknown): Cite[] =>
    !value || typeof value !== "object"
        ? []
        : "quote" in value && "found" in value
          ? [value as Cite]
          : Object.values(value).flatMap(citesIn);

/** 每个数各带页码的几种图表 */
const CHARTED: ReadonlySet<Block["type"]> = new Set([
    "stats",
    "bars",
    "scatter",
    "table",
]);

/**
 * 一块里论文的名字写在哪里。出自几篇时每处都写；都出自同一篇时只写一次：图表写在图下，
 * 免得第一个数后面比别的长出一截，其余的写在第一处；标题说清了是哪篇就只写页码。
 * 正文是连着读的，另按上文提到的是不是同一篇来定，见 Rich。
 */
export function introduced(
    block: Block,
    papers: BlockContext["papers"],
): Pick<BlockSurroundings, "named" | "sole" | "plain"> {
    const cites = citesIn(block).filter((cite) => cite.found);
    if (!cites.length) return {};
    const [{ paper }] = cites;
    if (cites.some((cite) => cite.paper !== paper))
        return { named: new Set(cites) };
    if ("title" in block && identifies(block.title, paper, papers))
        return { plain: true };
    return CHARTED.has(block.type)
        ? { sole: paper }
        : { named: new Set(cites.slice(0, 1)) };
}

/** 要写在图下的那篇论文 */
export const soleOf = (context: BlockSurroundings): PaperCard | undefined =>
    context.sole === undefined || context.plain
        ? undefined
        : elsewhere(context, context.sole);

const keysIn = (block: Block): string[] =>
    citesIn(block).flatMap((cite) => (cite.found ? [cite.paper] : []));

/** 这些块的出处和原图是不是来自几篇论文 */
export function isMixed(
    blocks: readonly Block[],
    context: BlockContext,
): boolean {
    const keys = blocks.flatMap((block) =>
        block.type === "figure" ? [block.paper] : keysIn(block),
    );
    return new Set(keys.map((key) => paperOf(context, key)?.key)).size > 1;
}

/** 第几个块最先带出处 */
export const openingOf = (blocks: readonly Block[]): number =>
    blocks.findIndex((block) => keysIn(block).length);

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
