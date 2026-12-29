// 书架怎么排：放得下就加宽条目铺满一行宽，放不下才照最窄的宽度横滑。

export interface ShelfFit {
    /** 一共几条 */
    count: number;
    /** 条目最窄几像素 */
    least: number;
    /** 条目最宽几像素，缺省不限 */
    most?: number;
}

export interface ShelfGrid {
    rows: number;
    /** 画面里正好放下几列 */
    columns: number;
}

/** width 是一行能用的宽度，rows 是最多叠几行 */
export function fitShelf(
    { count, least }: ShelfFit,
    width: number,
    rows: number,
    gap: number,
): ShelfGrid {
    const room = Math.max(1, Math.floor((width + gap) / (least + gap)));
    const needed = Math.max(1, Math.ceil(count / room));
    if (needed > rows) return { rows, columns: room };
    // 只有一条时也按两列的宽度放，不拉成横贯整页的一条
    const columns = Math.max(Math.ceil(count / needed), Math.min(2, room));
    return { rows: needed, columns };
}
