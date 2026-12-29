// results —— 面板里的一条结果，以及打了字之后怎样取舍和排序。
// 先比档位再比分数：名字全等、开头、中间，最后才是关键词；同档里常用的靠前。

import type { PaperCard } from "../../api/client";
import type { IconName } from "../../components/Icon";
import type { Command } from "../../ui/commands";
import { habit, settled } from "./frecency";
import { match, prepare, type Match, type Name, type Query } from "./match";

export const KINDS = [
    "action",
    "command",
    "paper",
    "group",
    "chapter",
    "thread",
    "saved",
    "setting",
] as const;
/** action 是对当前对象的操作，其余见 strings 里的组名 */
export type Kind = (typeof KINDS)[number] | "arxiv" | "fallback";

export interface Result {
    /** 全站唯一，记使用习惯用 */
    id: string;
    kind: Kind;
    label: string;
    /** 另一种语言的名字，显示在第二行，也参与搜索 */
    alt?: string;
    /** 第二行的说明，不参与搜索 */
    note?: string;
    /** 右端的小字 */
    side?: string;
    /** 上一层的名字，如「界面配色」 */
    path?: string;
    /** 同样算作名字的叫法 */
    names?: string[];
    /** 关键词，只在名字都对不上时才用 */
    words?: string[];
    rare?: boolean;
    icon?: IconName;
    hue?: number;
    paper?: PaperCard;
    /** 正在读的这篇里的章节，比别的论文里的靠前 */
    near?: boolean;
    keys?: string;
    checked?: boolean;
    danger?: boolean;
    /** 有下一层时，回车进入而不是执行。论文例外：回车是打开，→ 才进入 */
    within?: Command;
    run(): void;
    /** 整理好的名字，由 namesOf 在第一次比较时填上 */
    ready?: Names;
}

interface Names {
    label: Name;
    alt?: Name;
    names: Name[];
    words: Name[];
}

/** 名字末尾的省略号表示还有下一步，不算名字的一部分 */
const nameOf = (label: string): string =>
    label.endsWith("…") ? label.slice(0, -1) : label;

export const namesOf = (item: Result): Names =>
    (item.ready ??= {
        label: prepare(nameOf(item.label)),
        alt: item.alt ? prepare(item.alt) : undefined,
        names: (item.names ?? []).map(prepare),
        words: [item.path ?? "", ...(item.words ?? [])]
            .filter(Boolean)
            .map(prepare),
    });

export interface Found {
    result: Result;
    tier: number;
    score: number;
    marks: number[];
    altMarks: number[];
    /** 靠别的叫法找到的，写在名字后面，让人知道为什么是它 */
    via?: string;
}

/** 同样对得上时，谁更可能是要找的 */
const WEIGHT: Partial<Record<Kind, number>> = {
    action: 1.1,
    setting: 0.9,
    thread: 0.85,
    saved: 0.85,
    chapter: 0.4,
};
const RARE = 0.5;

const plain = (found: Result): Found => ({
    result: found,
    tier: 0,
    score: 0,
    marks: [],
    altMarks: [],
});

export const listed = (results: Result[]): Found[] => results.map(plain);

/** 只打了一个字母，什么都可能对上 */
const vague = (query: Query): boolean => /^[a-z]$/.test(query.text);

/** 第一个对得上的 */
function firstOf(query: Query, names: Name[]): Match | undefined {
    for (const name of names) {
        const hit = match(query, name);
        if (hit) return hit;
    }
    return undefined;
}

export function rate(query: Query, item: Result): Found | undefined {
    const far = item.kind === "chapter" && !item.near;
    if (far && vague(query)) return undefined;
    const { label, alt, names, words } = namesOf(item);
    const own = match(query, label);
    const other = alt && match(query, alt);
    const named = firstOf(query, names);
    const loose = own || other || named ? undefined : firstOf(query, words);
    if (!own && !other && !named && !loose) return undefined;

    // 别的论文里的章节太多、名字又雷同，全等也不能抢到论文和命令前面
    const top = item.kind === "chapter" ? (far ? 1 : 2) : 3;
    const best = plain(item);
    const offer = (
        hit: Match | undefined,
        tier: number,
        as: Partial<Found>,
    ) => {
        if (!hit || tier < best.tier) return;
        if (tier === best.tier && hit.score <= best.score) return;
        Object.assign(best, { marks: [], altMarks: [], via: undefined });
        Object.assign(best, { tier, score: hit.score }, as);
    };
    offer(loose, 0, {});
    offer(own, Math.min(top, own?.level ?? 0), { marks: own?.marks });
    offer(other, Math.min(top, other?.level ?? 0), { altMarks: other?.marks });
    if (named)
        names.forEach((name, i) => {
            const hit = match(query, name);
            // 名字本身也对上时，不必再解释是靠哪个叫法找到的
            offer(hit, Math.min(top, hit?.level ?? 0), {
                marks: own?.marks ?? [],
                via: own ? undefined : item.names![i],
            });
        });
    // 同一个输入反复选它，就提到上一档
    if (settled(query.text, item.id)) best.tier++;
    best.score *=
        (item.near ? 1 : (WEIGHT[item.kind] ?? 1)) *
        (item.rare ? RARE : 1) *
        (1 + 0.5 * habit(query.text, item.id));
    return best;
}

export const byRank = (a: Found, b: Found): number =>
    b.tier - a.tier || b.score - a.score;

/** 每组先显示这么多，其余要展开 */
const SHOWN: Partial<Record<Kind, number>> = {
    command: 6,
    paper: 6,
    group: 4,
    chapter: 4,
    thread: 3,
    saved: 4,
    setting: 4,
};

export interface Group {
    kind: Kind;
    rows: Found[];
    /** 收起了几条 */
    more: number;
}

/** 打了字之后的分组：组内按好坏排，组与组按各自最好的一条排 */
export function searchAll(
    query: Query,
    items: Result[],
    opened: ReadonlySet<string>,
): Group[] {
    const groups = new Map<Kind, Found[]>();
    for (const item of items) {
        const found = rate(query, item);
        if (!found) continue;
        // 打了字以后，对当前对象的操作与其余操作放在一起比
        const kind = item.kind === "action" ? "command" : item.kind;
        const rows = groups.get(kind);
        if (rows) rows.push(found);
        else groups.set(kind, [found]);
    }
    return [...groups]
        .map(([kind, rows]) => {
            rows.sort(byRank);
            const limit = opened.has(kind) ? Infinity : (SHOWN[kind] ?? 6);
            // 只多出一条时直接显示，不为它单设一行
            const cut = rows.length > limit + 1 ? limit : rows.length;
            return { kind, rows: rows.slice(0, cut), more: rows.length - cut };
        })
        .sort((a, b) => byRank(a.rows[0]!, b.rows[0]!));
}
