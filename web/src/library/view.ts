// 论文库怎么看：封面还是列表、封面多宽、按什么排。记在本机，下次打开照旧。

import { createSignal } from "solid-js";
import { isTerminal } from "../api/client";
import { publishedOf, titleOf, type Entry } from "./entries";

export const LAYOUTS = ["covers", "list"] as const;
export type Layout = (typeof LAYOUTS)[number];

export const SORTS = ["added", "read", "published", "title", "group"] as const;
export type Sort = (typeof SORTS)[number];

/** 封面宽度，像素 */
export const SIZE = { min: 128, max: 220, initial: 168, step: 4 } as const;

function kept<T>(key: string, parse: (saved: string | null) => T) {
    const read = () => {
        try {
            return parse(localStorage.getItem(key));
        } catch {
            return parse(null);
        }
    };
    const [get, update] = createSignal<T>(read());
    const set = (next: T) => {
        update(() => next);
        try {
            localStorage.setItem(key, String(next));
        } catch {
            // 隐私模式下只在本次会话生效
        }
    };
    return { get, set, refresh: () => void update(read) };
}

const oneOf =
    <T extends string>(values: readonly T[]) =>
    (saved: string | null): T =>
        values.find((value) => value === saved) ?? values[0];

const clampSize = (px: number): number =>
    Math.min(SIZE.max, Math.max(SIZE.min, Math.round(px)));

export const layout = kept("texlate-library-view", oneOf(LAYOUTS));
export const sort = kept("texlate-library-sort", oneOf(SORTS));
export const size = kept("texlate-library-size", (saved) =>
    clampSize(Number(saved) || SIZE.initial),
);

/** ⌘+ 与 ⌘-：一次一大步 */
export const zoom = (steps: number): void =>
    size.set(clampSize(size.get() + steps * SIZE.step * 5));

const names = new Intl.Collator("zh-Hans-u-co-pinyin", { numeric: true });

type GroupAt = (entry: Entry) => number;
/** 排在前面的值小；没有对应信息的排在后面 */
const RANKS: Record<Sort, (entry: Entry, at: GroupAt) => number | string> = {
    added: () => 0,
    read: ({ task }) => -(task.last_read_at ?? 0),
    published: ({ task }) => -Number(publishedOf(task).replace("-", "")),
    title: titleOf,
    group: (entry, at) => at(entry),
};
const compare = (a: number | string, b: number | string): number =>
    typeof a === "string" && typeof b === "string"
        ? names.compare(a, b)
        : Number(a) - Number(b);

/**
 * 按所选方式排好；相同的，进行中的在前，排队的跟在后面按先来后到，其余新的在前。
 * 排一次要比上万回，所以每篇要比的几样先各取一次。groupAt 是它的分组排第几。
 */
export function arrange(
    entries: readonly Entry[],
    by: Sort,
    groupAt: GroupAt = () => 0,
): Entry[] {
    return entries
        .map((entry) => {
            const { status } = entry.task;
            const added = Math.max(
                ...entry.editions.map((task) => task.created_at),
            );
            const queued = status === "queued";
            return {
                entry,
                first: RANKS[by](entry, groupAt),
                turn: isTerminal(status) ? 2 : Number(queued),
                then: queued ? added : -added,
            };
        })
        .sort(
            (a, b) =>
                compare(a.first, b.first) || a.turn - b.turn || a.then - b.then,
        )
        .map(({ entry }) => entry);
}
