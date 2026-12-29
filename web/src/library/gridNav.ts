// 方向键在网格里走到哪一项。左右按阅读顺序走并跨行，上下保持原来那一列：
// 遇到短的末行落到最靠近的一项，再离开末行时回到原来的列。

export interface Walk {
    index: number;
    /** 想停留的列，上下移动时不变 */
    column: number;
}

export const isWalkKey = (key: string): boolean =>
    /^(Arrow(Left|Right|Up|Down)|Home|End)$/.test(key);

/** 走一步；到边上时留在原处。index 为 -1 表示还没有光标，落到第一项 */
export function walk(
    from: Walk,
    key: string,
    columns: number,
    count: number,
): Walk {
    const at = (index: number) => ({ index, column: index % columns });
    if (from.index < 0 || key === "Home") return at(0);
    if (key === "End") return at(count - 1);
    if (key === "ArrowLeft" || key === "ArrowRight") {
        const next = from.index + (key === "ArrowLeft" ? -1 : 1);
        return next < 0 || next >= count ? from : at(next);
    }
    const row = Math.floor(from.index / columns) + (key === "ArrowUp" ? -1 : 1);
    if (row < 0 || row * columns >= count) return from;
    return {
        index: Math.min(row * columns + from.column, count - 1),
        column: from.column,
    };
}
