// 方向键在网格里走到哪一项。左右按阅读顺序走并跨行，上下保持原来那一列：
// 遇到短的一行落到最靠近的一项，再离开那一行时回到原来的列。

export interface Walk {
    index: number;
    /** 想停留的列，上下移动时不变 */
    column: number;
}

export const isWalkKey = (key: string): boolean =>
    /^(Arrow(Left|Right|Up|Down)|Home|End)$/.test(key);

/** 每一段都另起一行，换算成每行的项数 */
export const rowsOf = (
    sections: readonly number[],
    columns: number,
): number[] =>
    sections.flatMap((count) =>
        Array.from({ length: Math.ceil(count / columns) }, (_, row) =>
            Math.min(columns, count - row * columns),
        ),
    );

/** 走一步；到边上时留在原处。index 为 -1 表示还没有光标，落到第一项 */
export function walk(from: Walk, key: string, rows: readonly number[]): Walk {
    const starts: number[] = [];
    let count = 0;
    for (const length of rows) {
        starts.push(count);
        count += length;
    }
    const rowOf = (index: number) =>
        rows.findIndex((length, row) => index < starts[row] + length);
    const at = (index: number): Walk => ({
        index,
        column: index - starts[rowOf(index)],
    });
    if (!count) return from;
    if (from.index < 0 || key === "Home") return at(0);
    if (key === "End") return at(count - 1);
    if (key === "ArrowLeft" || key === "ArrowRight") {
        const next = from.index + (key === "ArrowLeft" ? -1 : 1);
        return next < 0 || next >= count ? from : at(next);
    }
    const row = rowOf(from.index) + (key === "ArrowUp" ? -1 : 1);
    if (row < 0 || row >= rows.length) return from;
    return {
        index: starts[row] + Math.min(from.column, rows[row] - 1),
        column: from.column,
    };
}
