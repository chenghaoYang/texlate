// 一个数、一句话在原文里有没有依据：核对到了哪一步，哪里对不上。标签、卡片、图表和复制的
// 文字都按这里的判断来说。

import type { Cite } from "../api/client";
import { claimed, lacking } from "./numerals";
import { s } from "./strings";

/** 出处管的是什么：一个数字，还是整张图的数据；缺省时是一句话 */
export type About = "number" | "chart";

/** 依据不足的两种情形：没找到出处；有引文，说的数却和它对不上 */
export type Doubt = "missing" | "mismatch";

type Maybe = Cite | null | undefined;

/** 在原文里找到的几处；一处也没找到时原样留下，好写明没找到 */
export function foundIn(cites: readonly Cite[]): readonly Cite[] {
    const found = cites.filter((cite) => cite.found);
    return found.length ? found : cites;
}

/** 同一页的几处并成一处，一篇论文的几页按先后排，免得一句话后面跟着几个一样的页码 */
export function merged(cites: readonly Cite[]): Cite[][] {
    const papers = new Map<string, Map<number, Cite[]>>();
    for (const cite of cites) {
        const pages = papers.get(cite.paper) ?? new Map<number, Cite[]>();
        const page = cite.page ?? 0;
        papers.set(
            cite.paper,
            pages.set(page, [...(pages.get(page) ?? []), cite]),
        );
    }
    return [...papers.values()].flatMap((pages) =>
        [...pages].sort(([a], [b]) => a - b).map(([, group]) => group),
    );
}

/** 一句话后面要写几个标签；没找到的几处只写一个 */
export function pagesOf(cites: readonly Cite[]): (readonly Cite[])[] {
    const kept = foundIn(cites);
    return !kept.length ? [] : kept[0].found ? merged(kept) : [kept];
}

/** 一组数字的出处怎样摆：都有依据又指向同一页时合成一处，否则各自跟在数字后面 */
export interface Sourcing {
    common?: Cite[];
    /** 有的数字找到了出处，因此没找到的要标出来 */
    some: boolean;
}

export function sourcing(cites: readonly Maybe[]): Sourcing {
    const found = cites.filter((cite): cite is Cite => !!cite?.found);
    const together =
        found.length > 1 &&
        found.length === cites.length &&
        found.every((cite) => cite.numbers) &&
        merged(found).length === 1;
    return { common: together ? found : undefined, some: found.length > 0 };
}

/** 图表里的一个数有什么疑问。some 表示同组有的数找到了出处；整组都没有时不逐个说 */
export function doubtOf(cite: Maybe, some: boolean): Doubt | undefined {
    if (cite?.found) return cite.numbers ? undefined : "mismatch";
    return cite || some ? "missing" : undefined;
}

/** 一处标签：几句引文，和它们替什么作证 */
export interface Backed {
    /** 都在同一页的引文，一个或几个 */
    cites: readonly Cite[];
    /** 同一句话的全部引文，有的在别的页，有的没找到；缺省时就是这几句 */
    along?: readonly Cite[];
    about?: About;
    /** 出处所配的那个数或那句话 */
    says?: string;
}

const printed = ({ cites }: Backed) => cites.every((cite) => cite.numbers);

/** 说到的数，和其中引文没写着的 */
function against({ cites, along = cites, says = "" }: Backed) {
    const claims = claimed(says);
    const quotes = along.flatMap((cite) => (cite.found ? cite.quote : []));
    return { claims, lost: lacking(claims, quotes) };
}

/** 说的数和引文对不上：图表里的数没有核对上，或者一句话说到了实测值、引文里却一个数也没有 */
export function mismatched(backed: Backed): boolean {
    if (!backed.cites[0]?.found) return false;
    if (printed(backed) || backed.about === "chart") return false;
    if (backed.about === "number") return true;
    const { claims, lost } = against(backed);
    return (
        lost.length === claims.length && claims.some((each) => each.measured)
    );
}

/** 核对到了哪一步，写在卡片底下 */
export function standing(backed: Backed): string {
    const { cites, about } = backed;
    const { page, found, quote } = cites[0];
    if (!found) return quote ? s.notInPaper : s.noQuote;
    const all = printed(backed);
    if (about === "chart") return all ? s.chartPrinted(page) : s.dataFrom(page);
    const { claims, lost } = against(backed);
    const missed = lost.filter((each) => each.measured);
    const told =
        about === "number"
            ? all
                ? s.numbersIn(cites.length)
                : // 数写在引文里却没有核对上：引的是表格里另一项的那一行
                  claims.length && !lost.length
                  ? s.otherRow
                  : s.numberOut
            : all
              ? s.saidIn
              : missed.length
                ? s.lacks(missed.map((each) => each.text))
                : "";
    return [s.found(page), told].filter(Boolean).join(s.pause);
}
