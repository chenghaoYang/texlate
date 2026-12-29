// 大卡的排布：每行一宽一窄，逐行互换位置；单数时第一张独占整行。
// 尽量照着原来的先后排，只在同一行里调换，把宽的位置让给需要横向铺开的版式。

import type { Story } from "../../api/client";

export type Format = Story["format"] | "invite";
export type Span = "full" | "wide" | "narrow";

export interface Cell<T> {
    item: T;
    span: Span;
}

/** 两篇并排、几篇连成线都要横着放，封面图也是越宽越好看 */
const WIDE: readonly Format[] = ["cover", "versus", "thread"];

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

/** 每行放几张：三张一行放不整齐时用两张一行补齐，不留单独一张 */
function rowSizes(count: number, columns: number): number[] {
    if (columns < 2) return Array.from({ length: count }, () => 1);
    if (columns === 2 || count < 3)
        return count % 2
            ? [1, ...rowSizes(count - 1, 2)]
            : Array.from({ length: count / 2 }, () => 2);
    const pairs = (3 - (count % 3)) % 3;
    return [
        ...Array.from({ length: (count - pairs * 2) / 3 }, () => 3),
        ...Array.from({ length: pairs }, () => 2),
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
    return rowSizes(items.length, columns).map((size) => {
        const first = rest.shift()!;
        if (size === 1)
            return [{ item: first, span: columns < 2 ? "wide" : "full" }];
        const row = [first];
        let wide = needsWidth(first) ? first : undefined;
        while (row.length < size) {
            // 一行里最多一张要横着铺开的，其余从后面几张里挑合适的
            const fit = rest
                .slice(0, LOOKAHEAD)
                .findIndex((item) => needsWidth(item) !== !!wide);
            const [next] = rest.splice(Math.max(0, fit), 1);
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

export interface Box {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

const between = (low: number, high: number, from: number, to: number) =>
    Math.max(0, low - to, from - high);

/** 方向键该去哪一个：先看那个方向上离得最近的，再看有没有对齐；没有时返回 −1 */
export function nearest(
    from: Box,
    boxes: readonly Box[],
    key: "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight",
): number {
    const across = key === "ArrowLeft" || key === "ArrowRight";
    let best = -1;
    let least = Infinity;
    boxes.forEach((box, i) => {
        const gap =
            key === "ArrowUp"
                ? from.top - box.bottom
                : key === "ArrowDown"
                  ? box.top - from.bottom
                  : key === "ArrowLeft"
                    ? from.left - box.right
                    : box.left - from.right;
        if (gap < -4) return;
        const aside = across
            ? between(from.top, from.bottom, box.top, box.bottom)
            : between(from.left, from.right, box.left, box.right);
        // 横着走不换行，竖着走可以落到没有正对着的那一个
        if (across && aside > 0) return;
        const shift = across
            ? Math.abs(box.top - from.top)
            : Math.abs(box.left - from.left);
        const cost = gap + aside * 3 + shift * 0.2;
        if (cost < least) {
            least = cost;
            best = i;
        }
    });
    return best;
}
