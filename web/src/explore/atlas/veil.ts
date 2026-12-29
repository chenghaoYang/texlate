// 字底下的点：岛名和要紧的题目可以盖住小一些的点，盖住的退淡，放大到离开以后恢复。

import { clash, type Dot, type Label, type Slot } from "./labels";

/** 每篇论文在哪段比例里被字压着；不会被压着的是空区间 */
export interface Veil {
    from: Float32Array;
    to: Float32Array;
}

/**
 * labels 与 slots 一一对应，count 是论文总数，dots 的 own 是论文的下标。字的大小不变，
 * 放大时压住的点越来越少，所以一篇只记最久的那一段。
 */
export function veil(
    labels: readonly Label[],
    slots: readonly Slot[][],
    dots: readonly Dot[],
    count: number,
): Veil {
    const from = new Float32Array(count);
    const to = new Float32Array(count);
    labels.forEach(({ x, y, forms, own, over, yields }, i) => {
        if (!over && !yields) return;
        for (const slot of slots[i]) {
            const { w, h, spots } = forms[slot.form];
            const [left, top] = spots[slot.spot];
            for (const dot of dots) {
                if (dot.own === undefined || dot.own === own) continue;
                const across = clash(x - dot.x, left + w / 2, w / 2 + dot.r);
                const down = clash(y - dot.y, top + h / 2, h / 2 + dot.r);
                const start = Math.max(across[0], down[0], slot.from);
                const end = Math.min(across[1], down[1], slot.to);
                if (end <= Math.max(start, to[dot.own])) continue;
                from[dot.own] = start;
                to[dot.own] = end;
            }
        }
    });
    return { from, to };
}
