// 论文库怎么看：封面还是列表、封面多宽、按什么排。记在本机，下次打开照旧。

import { createSignal } from "solid-js";
import { isTerminal } from "../api/client";
import { monthOf, titleOf, type Item } from "./entries";

export const LAYOUTS = ["covers", "list"] as const;
export type Layout = (typeof LAYOUTS)[number];

export const SORTS = ["added", "read", "published", "title", "group"] as const;
export type Sort = (typeof SORTS)[number];
/** 看「稍后读」时，「最近添加」说的是最近存入 */
export type Order = Sort | "kept";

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

/** 与它同组的排第几，和它是倒数第几个存入「稍后读」的 */
interface Places {
    group(item: Item): number;
    kept(item: Item): number;
}
/** 排在前面的值小；没有对应信息的排在后面 */
const RANKS: Record<Order, (item: Item, at: Places) => number | string> = {
    added: () => 0,
    kept: (item, at) => at.kept(item),
    read: ({ task }) => -(task?.last_read_at ?? 0),
    published: (item) => -Number(monthOf(item).replace("-", "")),
    title: titleOf,
    group: (item, at) => at.group(item),
};
/**
 * 名次相同时：正在进行的在前，排队的跟在后面按先来后到，其余新的在前，还没收进来的
 * 在最后，刚存的在前。
 */
function turnOf(item: Item, at: Places): [stage: number, then: number] {
    if (!item.task) return [3, at.kept(item)];
    const added = Math.max(...item.editions.map((task) => task.created_at));
    const { status } = item.task;
    return status === "queued"
        ? [1, added]
        : [isTerminal(status) ? 2 : 0, -added];
}
const compare = (a: number | string, b: number | string): number =>
    typeof a === "string" && typeof b === "string"
        ? names.compare(a, b)
        : Number(a) - Number(b);

/** 按所选方式排好。排一次要比上万回，所以每篇要比的几样先各取一次 */
export function arrange<T extends Item>(
    items: readonly T[],
    by: Order,
    at: Places = { group: () => 0, kept: () => 0 },
): T[] {
    return items
        .map((item) => {
            const [stage, then] = turnOf(item, at);
            return { item, first: RANKS[by](item, at), stage, then };
        })
        .sort(
            (a, b) =>
                compare(a.first, b.first) ||
                a.stage - b.stage ||
                a.then - b.then,
        )
        .map(({ item }) => item);
}
