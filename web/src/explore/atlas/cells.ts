// 空间索引：按格子存放，查附近的点或相交的框时只看碰得到的几格。

export interface Rect {
    x: number;
    y: number;
    w: number;
    h: number;
}

export const overlaps = (a: Rect, b: Rect): boolean =>
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export interface Cells<T> {
    add(item: T, area: Rect): void;
    /** 逐个给出可能碰到这块区域的内容；visit 返回 true 时停止。同一项可能给出多次 */
    visit(area: Rect, visit: (item: T, area: Rect) => boolean | void): boolean;
}

export function createCells<T>(size: number): Cells<T> {
    const cells = new Map<number, { item: T; area: Rect }[]>();
    const each = (area: Rect, run: (id: number) => boolean | void): boolean => {
        const right = Math.floor((area.x + area.w) / size);
        const bottom = Math.floor((area.y + area.h) / size);
        for (let j = Math.floor(area.y / size); j <= bottom; j++)
            for (let i = Math.floor(area.x / size); i <= right; i++)
                if (run((j + 4096) * 8192 + i + 4096)) return true;
        return false;
    };
    return {
        add(item, area) {
            each(area, (id) => {
                const cell = cells.get(id);
                if (cell) cell.push({ item, area });
                else cells.set(id, [{ item, area }]);
            });
        },
        visit: (area, visit) =>
            each(area, (id) =>
                cells
                    .get(id)
                    ?.some((entry) => visit(entry.item, entry.area) === true),
            ),
    };
}
