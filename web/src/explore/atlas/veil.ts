// 岛名底下的点：找不到空处的岛名可以盖住几个点。露一半在外面的像是笔画或污点，所以
// 盖住的和挨着的都藏起来，放大到离开以后再出现。

import { clash, type Dot, type Label, type Slot } from "./labels";
import { AIR } from "./seats";

/** 第 paper 篇的点在这段比例里被字压着 */
export interface Veiled {
    paper: number;
    from: number;
    to: number;
}

/** labels 与 slots 一一对应，dots 的 own 是论文的下标；同一篇可能先后被几处字压着 */
export const veil = (
    labels: readonly Label[],
    slots: readonly Slot[][],
    dots: readonly Dot[],
): Veiled[] =>
    labels.flatMap(({ x, y, forms, yields }, i) => {
        if (!yields) return [];
        return slots[i].flatMap((slot) => {
            const { w, h, spots } = forms[slot.form];
            const [left, top] = spots[slot.spot];
            return dots.flatMap((dot): Veiled[] => {
                if (dot.own === undefined) return [];
                // 少算一像素，刚好让开的不算挨着
                const reach = dot.r + AIR - 1;
                const across = clash(x - dot.x, left + w / 2, w / 2 + reach);
                const down = clash(y - dot.y, top + h / 2, h / 2 + reach);
                const from = Math.max(across[0], down[0], slot.from);
                const to = Math.min(across[1], down[1], slot.to);
                return from < to ? [{ paper: dot.own, from, to }] : [];
            });
        });
    });
