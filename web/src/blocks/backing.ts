// 一个数、一句话在原文里有没有依据：核对到了哪一步，哪里对不上。数是服务端核对的，这里只管
// 怎么说；标签、卡片、图表和复制的文字都用同一套说法。

import { currentLang } from "../i18n";
import type { Cite, PassageTable, Said } from "../api/client";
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
    about?: About;
    /** 标签所跟的那句话。同一处出处可能配着好几句，靠它认出说的是其中哪几个数 */
    says?: string;
    /** 图上这一点的数值。整张图只有一处出处时服务端没有逐个核对，按数值在引文里认 */
    value?: number;
}

/** 图表里一个数的出处。没在原文里找到的，没有可看的 */
export const backing = (cite: Maybe): Backed | undefined =>
    cite?.found ? { cites: [cite], about: "number" } : undefined;

type Why = Exclude<Said["why"], "">;

/** 先说错得明显的 */
const WHY: readonly Why[] = ["unit", "sign", "row", "absent", "page"];
/** 引文里写着，却是另一个意思 */
const WRONG: readonly Why[] = ["unit", "sign", "row"];

const escaped = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&");

/** 认出一个数的正则，字之间多出的空格不算。前后还连着数字的是另一个数：18.0% 里没有 8.0%；
 *  末尾是字母的，后面也不能再连着字母：ones 里没有 one */
export const numeral = (text: string): string =>
    "(?<!\\d|\\d[.,])" +
    Array.from(text.replace(/\s+/g, ""), escaped).join("\\s*") +
    (/[A-Za-z]$/.test(text) ? "(?![A-Za-z\\d])" : "(?!\\d|[.,]\\d)");

/** 这处标签管着的几个数。同一页的两句引文可能都说到同一个数，只算一次 */
export function saidIn({ cites, says }: Backed): Said[] {
    const told = new Map<string, Said>();
    for (const each of cites.flatMap(({ said }) => said))
        if (says === undefined || new RegExp(numeral(each.text)).test(says))
            told.set([each.text, each.why, each.written].join("\n"), each);
    return [...told.values()];
}

/** 文字里写着的数；T5 里的 5 不是，0.5–0.7 中间的不是负号 */
const NUMBERS = /(?<![\p{L}\d.,])(?:(?<![^\s(（])[-−–])?\d[\d,]*(?:\.\d+)?/gu;
const valueOf = (written: string) =>
    Number(written.replace(/[−–]/u, "-").replace(/,/g, ""));

/** 引文里这样写的一个数，是不是正说到的 */
export function tells(backed: Backed): (written: string) => boolean {
    const said = saidIn(backed);
    return backed.value === undefined || said.length
        ? (written) => said.some((each) => each.written === written)
        : (written) => valueOf(written) === backed.value;
}

/** 引文里要标出的几个数，照引文里的写法 */
export const writtenIn = (backed: Backed): string[] => [
    ...saidIn(backed).map(({ written }) => written),
    ...backed.cites
        .flatMap(({ quote }) => quote.match(NUMBERS) ?? [])
        .filter(tells(backed)),
];

/** 整张图只有一处出处时，这一点的数在不在引文里；在就能指给人看。一位的整数到处都有，不算 */
export function pointed(
    cite: Maybe,
    value: number | undefined,
): Backed | undefined {
    if (!cite?.found || value === undefined) return undefined;
    if (String(Math.abs(value)).length < 2) return undefined;
    const backed = { cites: [cite], value };
    return writtenIn(backed).length ? backed : undefined;
}

const printed = ({ cites }: Backed) => cites.every((cite) => cite.numbers);

/** 说的数和引文对不上。一句话里只缺其中几个时不算：别的数已经说明引的就是这一处 */
export function mismatched(backed: Backed): boolean {
    const { cites, about } = backed;
    if (!cites[0]?.found || printed(backed) || about === "chart") return false;
    if (about === "number") return true;
    const said = saidIn(backed);
    return (
        said.some(({ why }) => WRONG.some((each) => each === why)) ||
        (said.length > 0 && said.every(({ why }) => why))
    );
}

/** 哪几个数怎样对不上，一种情形一句；都对得上时是空的 */
export function reasons(backed: Backed): string {
    const { cites, about } = backed;
    if (!cites[0]?.found || printed(backed) || about === "chart") return "";
    const said = saidIn(backed);
    // 早先存下的回答没有记下是怎样对不上的
    if (!said.length) return about === "number" ? s.why.absent("") : "";
    /** 图上只有这一个数时不必指明是哪个 */
    const named = (text: string) =>
        about === "number" && said.length === 1 ? "" : text;
    return WHY.flatMap((why) => {
        const off = said.filter((each) => each.why === why);
        if (why === "unit" || why === "sign")
            return off.map(({ text, written }) =>
                s.why[why](written, named(text)),
            );
        const names = off.map(({ text }) => text).join(s.comma);
        return names ? s.why[why](named(names)) : [];
    }).join(s.semicolon);
}

/** 核对到了哪一步，写在卡片底下。画出了原表的，写是哪一张 */
export function standing(backed: Backed, table?: PassageTable): string {
    const { cites, about } = backed;
    const { page, found, quote } = cites[0];
    if (!found) return quote ? s.notInPaper : s.noQuote;
    const off = reasons(backed);
    if (table) {
        const { kind, name, number } = table;
        const called = name?.[currentLang()] ?? s.floats[kind];
        return s.tableOn(called, number, page!) + (off && s.but(off));
    }
    const all = printed(backed);
    if (about === "chart") return all ? s.chartPrinted(page) : s.dataFrom(page);
    if (!all) return s.found(page) + (off && s.but(off));
    if (about !== "number") return s.found(page) + s.pause + s.saidIn;
    const said = saidIn(backed);
    const count = Math.max(said.length, cites.length);
    const elsewhere = said.some(({ why }) => why === "page");
    return (
        s.found(page) +
        s.pause +
        (elsewhere ? s.numbersOnPage(count) : s.numbersIn(count))
    );
}
