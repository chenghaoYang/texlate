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

const latest = (entry: Entry): number =>
    Math.max(...entry.editions.map((task) => task.created_at));

/** 进行中的在最前，排队的跟在后面按先来后到，其余新的在前 */
const byAdded = (a: Entry, b: Entry): number => {
    const rank = ({ task }: Entry) =>
        isTerminal(task.status) ? 2 : task.status === "queued" ? 1 : 0;
    return (
        rank(a) - rank(b) ||
        (rank(a) === 1 ? latest(a) - latest(b) : latest(b) - latest(a))
    );
};

const names = new Intl.Collator("zh-Hans-u-co-pinyin", { numeric: true });

/** 按所选方式排好；没有对应信息的排在后面，其余相同时新的在前 */
export function arrange(
    entries: readonly Entry[],
    by: Sort,
    groupAt: (entry: Entry) => number = () => 0,
): Entry[] {
    const compare: Record<Sort, (a: Entry, b: Entry) => number> = {
        added: byAdded,
        read: (a, b) => (b.task.last_read_at ?? 0) - (a.task.last_read_at ?? 0),
        published: (a, b) =>
            publishedOf(b.task).localeCompare(publishedOf(a.task)),
        title: (a, b) => names.compare(titleOf(a), titleOf(b)),
        group: (a, b) => groupAt(a) - groupAt(b),
    };
    return [...entries].sort((a, b) => compare[by](a, b) || byAdded(a, b));
}
