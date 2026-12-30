// 明天想多看什么：今天的论文里反复出现、又还没单独关注的主题。一天就这几样，
// 选了不换上别的，也不会越点越多。

import { createEffect, createSignal, onMount, untrack } from "solid-js";
import type { Edition } from "../../api/client";
import {
    alike,
    directionCalled,
    follow,
    interests,
    loadDirections,
    nameOf,
    unfollow,
    type Direction,
} from "../interests/directions";
import { MOST } from "./evening";

const KEY = "texlate-today-wishes";
/** 同一个方向先只取这么多，免得全是它的 */
const EACH = 2;
/** 故事里讲到的比书架上的更像今天在看的 */
const TOLD = 2;

/** 从各个方向的关键词里挑：今天出现得多的在前，已经单独关注的不再给 */
export function wishesFrom(
    edition: Edition,
    directions: readonly Direction[],
): string[] {
    const times = new Map<string, number>();
    const count = (papers: readonly string[], worth: number) => {
        for (const key of papers)
            for (const topic of edition.papers[key]?.topics ?? [])
                times.set(topic, (times.get(topic) ?? 0) + worth);
    };
    for (const { papers } of edition.stories) count(papers, TOLD);
    for (const { papers } of edition.shelves) count(papers, 1);

    const followed = (word: string) =>
        directions.some((one) => alike(nameOf(one), word));
    const often = (word: string) => times.get(word) ?? 0;
    const found = directions
        .filter(({ muted }) => !muted)
        .flatMap(({ key, keywords }) =>
            keywords
                .filter((word) => !followed(word))
                .toSorted((a, b) => often(b) - often(a))
                .map((word, i) => ({ key, word, spare: i >= EACH })),
        )
        .toSorted(
            (a, b) => +a.spare - +b.spare || often(b.word) - often(a.word),
        );
    // 天上放得下几颗星，就给几样
    return [...new Set(found.map(({ word }) => word))].slice(0, MOST);
}

interface Kept {
    date: string;
    names: string[];
}

function kept(date: string): string[] {
    try {
        const old = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Kept;
        return old.date === date ? old.names : [];
    } catch {
        return [];
    }
}

/** 不给 edition 时没有这一行，往期就是这样 */
export function createWishes(edition: () => Edition | undefined) {
    const [names, setNames] = createSignal<string[]>([]);
    onMount(() => {
        if (edition()) void loadDirections();
    });
    createEffect(() => {
        const now = edition();
        if (!now || !interests.loaded) return setNames([]);
        const old = kept(now.date);
        const next = old.length
            ? old
            : untrack(() => wishesFrom(now, interests.list));
        setNames(next);
        try {
            localStorage.setItem(
                KEY,
                JSON.stringify({ date: now.date, names: next } satisfies Kept),
            );
        } catch {
            // 存不下时只在这次会话里不变
        }
    });
    const picked = (name: string) => directionCalled(name)?.muted === false;
    return {
        names,
        picked,
        toggle(name: string): void {
            const known = directionCalled(name);
            void (known && !known.muted ? unfollow(known) : follow(name));
        },
    };
}
