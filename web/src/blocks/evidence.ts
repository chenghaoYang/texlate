// 出处旁边给读者看的证据。引文是一句话时，看它在译稿里的前后文和译文；是表格里的一行时，画出
// 那张表，标出是哪一格；两样都没有，换成原文那一块的截图。

import {
    api,
    type Cite,
    type PassageContext,
    type PassageTable,
} from "../api/client";
import { tells, type Backed } from "./backing";
import { paperOf, type BlockContext } from "./context";

/** 引文所在的原表，和问的是哪几句：格子上记的第几句，照这个次序数 */
export interface Origin {
    table: PassageTable;
    quotes: readonly string[];
}

export type Evidence =
    { passage: PassageContext } | { origin: Origin } | { image: string };

/** 前后文各留引文旁边的这么多字，截在词的边界上 */
const NEARBY = 170;
const tail = (text: string) =>
    text.length > NEARBY
        ? `…${text.slice(-NEARBY).replace(/^\S*\s/, "")}`
        : text;
const head = (text: string) =>
    text.length > NEARBY
        ? `${text.slice(0, NEARBY).replace(/\s\S*$/, "")}…`
        : text;

/** 截图先取回来再用，卡片打开时不会空着一块；取不到时返回空 */
const loaded = (url: string) =>
    new Promise<string | undefined>((resolve) => {
        const image = new Image();
        image.onload = () => resolve(url);
        image.onerror = () => resolve(undefined);
        image.src = url;
    });

const none = () => undefined;

async function find(
    task: string,
    page: number,
    quotes: readonly string[],
): Promise<Evidence | undefined> {
    const [only, ...more] = quotes;
    const passage = more.length
        ? undefined
        : await api.passageContext(task, page, only).catch(none);
    if (passage) {
        const { before, after } = passage;
        return {
            passage: { ...passage, before: tail(before), after: head(after) },
        };
    }
    const table = await api.passageTable(task, page, quotes).catch(none);
    if (table) return { origin: { table, quotes } };
    if (more.length) return undefined;
    const image = await loaded(api.passageUrl(task, page, only));
    return image ? { image } : undefined;
}

/** 一次最多问这么多句 */
const MOST = 12;
/** 看过的留着，再指到时立刻就有 */
const KEPT = 60;
const kept = new Map<string, Promise<Evidence | undefined>>();

/** 几句时只有都落在一张表里才有 */
async function ask(
    context: BlockContext,
    cites: readonly Cite[],
): Promise<Evidence | undefined> {
    const [{ paper, page, found }] = cites;
    const task = paperOf(context, paper)?.task_id;
    const quotes = [...new Set(cites.map(({ quote }) => quote))];
    if (!task || !page || !found || quotes.length > MOST) return undefined;
    const key = [task, page, ...quotes].join("\n");
    const finding = kept.get(key) ?? find(task, page, quotes);
    kept.delete(key);
    kept.set(key, finding);
    if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
    const evidence = await finding;
    // 没取到的可能只是一时连不上，下回再问
    if (!evidence) kept.delete(key);
    return evidence;
}

/**
 * 同一页的几句引文的证据。among 是同一张图里全部的出处：同一页的都在一张表里时画那一张，
 * 看下一个数时表不动，只有亮着的格子换地方。
 */
export async function evidenceOf(
    context: BlockContext,
    cites: readonly Cite[],
    among: readonly Cite[] = [],
): Promise<Evidence | undefined> {
    const [{ paper, page }] = cites;
    const beside = among.filter(
        (cite) => cite.found && cite.paper === paper && cite.page === page,
    );
    return (
        (beside.length > cites.length && (await ask(context, beside))) ||
        ask(context, cites)
    );
}

/** 原表里要标出的地方：引文占的几行，说到的数在哪几格 */
interface Marks {
    rows: readonly number[];
    cells: PassageTable["cells"];
}

/** 这处出处说的是原表的哪几行、哪几格 */
export function markedIn({ table, quotes }: Origin, backed: Backed): Marks {
    const places = backed.cites.map((cite) => {
        const at = quotes.indexOf(cite.quote);
        const told = tells({ ...backed, cites: [cite] });
        const own = table.cells.filter(({ quote }) => quote === at);
        return { at, own, cells: own.filter(({ number }) => told(number)) };
    });
    const every = quotes.every((_, i) => places.some(({ at }) => at === i));
    return {
        rows: every
            ? table.quoted
            : places.flatMap(({ own }) => own.map(({ row }) => row)),
        cells: places.flatMap(({ cells }) => cells),
    };
}
