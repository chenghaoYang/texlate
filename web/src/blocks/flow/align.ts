// 流程图横过来的位置：每格靠近它的邻居，差几个像素的拉成一条直线。

import { mean, type Cell, type Near } from "./rank";

/** 相差不到这么多的两端拉成一条直线，否则看着是画歪了 */
const SNAP = 12;

/**
 * 在保持先后与最小间距的前提下，让每个位置尽量靠近想去的地方。
 * 减去累计间距后就是一次保序回归。
 */
export function settle(
    wanted: number[],
    gaps: number[],
    weights: number[],
): number[] {
    const offset: number[] = [];
    gaps.reduce((sum, gap, i) => (offset[i] = sum + gap), 0);
    const pools: { sum: number; weight: number; count: number }[] = [];
    wanted.forEach((want, i) => {
        pools.push({
            sum: (want - offset[i]) * weights[i],
            weight: weights[i],
            count: 1,
        });
        while (pools.length > 1) {
            const last = pools[pools.length - 1];
            const previous = pools[pools.length - 2];
            if (previous.sum / previous.weight <= last.sum / last.weight) break;
            previous.sum += last.sum;
            previous.weight += last.weight;
            previous.count += last.count;
            pools.pop();
        }
    });
    return pools
        .flatMap((pool) =>
            Array.from({ length: pool.count }, () => pool.sum / pool.weight),
        )
        .map((value, i) => value + offset[i]);
}

/** 每格向邻居靠拢直到不动，再把只差几个像素的拉到一条线上 */
export function align(
    rows: Cell[][],
    before: Near,
    after: Near,
    beside: number,
): Map<string, number> {
    const cells = new Map(rows.flat().map((cell) => [cell.id, cell]));
    const near = new Map(
        [...cells.keys()].map((id) => [
            id,
            [...(before.get(id) ?? []), ...(after.get(id) ?? [])],
        ]),
    );
    const middle = new Map<string, number>();
    const gaps = rows.map((row) =>
        row.map((cell, i) => {
            if (!i) return 0;
            const other = row[i - 1];
            const space = cell.dummy || other.dummy ? beside * 0.7 : beside;
            return (cell.cross + other.cross) / 2 + space;
        }),
    );
    const place = (
        at: number,
        want: (cell: Cell) => number,
        weigh: (cell: Cell) => number,
    ): number => {
        const row = rows[at];
        const spots = settle(row.map(want), gaps[at], row.map(weigh));
        const moved = spots.map((spot, i) =>
            Math.abs(spot - (middle.get(row[i].id) ?? spot)),
        );
        spots.forEach((spot, i) => middle.set(row[i].id, spot));
        return Math.max(0, ...moved);
    };
    /** 长线中段彼此拉得更紧，才走得直 */
    const pulled = (cell: Cell): number => {
        const pulls = near.get(cell.id)!.map((id) => ({
            at: middle.get(id)!,
            by: !cell.dummy ? 1 : cells.get(id)!.dummy ? 8 : 2,
        }));
        const weight = pulls.reduce((sum, { by }) => sum + by, 0);
        return weight
            ? pulls.reduce((sum, { at, by }) => sum + at * by, 0) / weight
            : middle.get(cell.id)!;
    };
    rows.forEach((_, i) =>
        place(
            i,
            () => 0,
            () => 1,
        ),
    );
    // 图很小，几十轮就不动了；上限只防意外
    for (let round = 0; round < 400; round++) {
        let moved = 0;
        for (let i = 0; i < rows.length; i++)
            moved = Math.max(
                moved,
                place(
                    round % 2 ? rows.length - 1 - i : i,
                    pulled,
                    (cell) => 1 + near.get(cell.id)!.length,
                ),
            );
        if (moved < 0.02) break;
    }

    const layer = new Map(
        rows.flatMap((row, i) => row.map((cell) => [cell.id, i] as const)),
    );
    const group = new Map([...cells.keys()].map((id) => [id, [id]]));
    const apart = ([a, b]: readonly [string, string]) =>
        Math.abs(middle.get(a)! - middle.get(b)!);
    const pairs = [...after].flatMap(([a, ids]) =>
        ids.map((b) => [a, b] as const),
    );
    for (const pair of pairs.sort((p, q) => apart(p) - apart(q))) {
        const [a, b] = pair.map((id) => group.get(id)!);
        if (a === b || apart(pair) > SNAP) continue;
        const joined = [...a, ...b];
        // 同一层的两格不能落在一条线上
        if (new Set(joined.map((id) => layer.get(id))).size < joined.length)
            continue;
        for (const id of joined) group.set(id, joined);
    }
    const line = new Map(
        [...group].map(([id, ids]) => [
            id,
            mean(ids.map((one) => middle.get(one)!)),
        ]),
    );
    rows.forEach((_, i) =>
        place(
            i,
            (cell) => line.get(cell.id)!,
            (cell) => group.get(cell.id)!.length ** 2,
        ),
    );
    return middle;
}
