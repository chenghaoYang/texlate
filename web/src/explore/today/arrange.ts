// 大卡的排布：每行一宽一窄，逐行互换位置，第一张在两列时独占整行。
// 尽量照着原来的先后排，只在同一行里调换，把宽的位置让给需要横向铺开的版式。

import type { Story } from "../../api/client";

export type Format = Story["format"] | "invite" | "lead";
export type Span = "full" | "wide" | "narrow";

export interface Cell<T> {
    item: T;
    span: Span;
}

/** 两篇并排、几篇连成线都要横着放，封面图也是越宽越好看 */
const WIDE: readonly Format[] = ["cover", "lead", "versus", "thread"];

const NARROW = 401;
const GAP = 16;
/** 宽卡至少比窄卡宽一截，才看得出主次 */
const ROOMY = 480;

/** 正文区这么宽时一行放几张 */
export const columnsFor = (width: number): number =>
    width >= ROOMY + 2 * (NARROW + GAP)
        ? 3
        : width >= ROOMY + NARROW + GAP
          ? 2
          : 1;

const pairs = (count: number): number[] =>
    Array.from({ length: count / 2 }, () => 2);

/** 每行放几张。凑不满的行用两张一行补齐，不留单独一张跟在后面 */
function rowSizes(count: number, columns: number): number[] {
    if (columns < 2) return Array.from({ length: count }, () => 1);
    if (columns === 2 || count < 3) {
        if (count % 2) return [1, ...pairs(count - 1)];
        // 双数时隔一行再来一张整行的，第一张才能照样铺满
        return count < 6 ? pairs(count) : [1, 2, 1, ...pairs(count - 4)];
    }
    const spare = (3 - (count % 3)) % 3;
    return [
        ...Array.from({ length: (count - spare * 2) / 3 }, () => 3),
        ...pairs(spare * 2),
    ];
}

/** 往后看几张，找一张与同行版式互补的 */
const LOOKAHEAD = 3;

export function arrange<T extends { format: Format }>(
    items: readonly T[],
    columns: number,
): Cell<T>[][] {
    const rest = [...items];
    let turn = 0;
    /** 从后面几张里取一张合适的，没有就取下一张 */
    const take = (fits: (item: T) => boolean): T => {
        const at = rest.slice(0, LOOKAHEAD).findIndex(fits);
        return rest.splice(Math.max(0, at), 1)[0];
    };
    return rowSizes(items.length, columns).map((size, index) => {
        if (columns < 2) return [{ item: rest.shift()!, span: "wide" }];
        if (size === 1)
            return [
                {
                    item: index ? take(needsWidth) : rest.shift()!,
                    span: "full",
                },
            ];
        const first = rest.shift()!;
        const row = [first];
        let wide = needsWidth(first) ? first : undefined;
        while (row.length < size) {
            // 一行里最多一张要横着铺开的
            const next = take((item) => needsWidth(item) !== !!wide);
            row.push(next);
            if (!wide && needsWidth(next)) wide = next;
        }
        const slot = turn++ % 2 ? size - 1 : 0;
        const lead = wide ?? row[slot];
        const others = row.filter((item) => item !== lead);
        others.splice(slot, 0, lead);
        return others.map((item) => ({
            item,
            span: item === lead ? "wide" : "narrow",
        }));
    });
}

const needsWidth = ({ format }: { format: Format }) => WIDE.includes(format);

/**
 * 书架里去掉一部分论文后剩下的次序：空出来的位置由排在最后的补上，
 * 其余论文留在原处，正在看的那一排不会整体挪动。
 */
export function refill(
    keys: readonly string[],
    gone: (key: string) => boolean,
): string[] {
    const shown = [...keys];
    for (let i = 0; i < shown.length; i++)
        while (i < shown.length && gone(shown[i])) {
            const last = shown.pop()!;
            if (i < shown.length) shown[i] = last;
        }
    return shown;
}
