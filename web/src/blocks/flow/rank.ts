// 流程图里每一步排在第几层，同一层里谁先谁后。

export interface Link {
    source: string;
    target: string;
    label?: string;
}
/** 谁挨着谁：一格的编号到邻居的编号 */
export type Near = Map<string, string[]>;
/** 一格：节点，或长连线穿过中间层时占的窄位。沿流程方向的轴叫 main，横过来的叫 cross */
export interface Cell {
    id: string;
    main: number;
    cross: number;
    dummy: boolean;
}

/** 两端都在、又不指向自己的连线 */
export const usable = (ids: string[], links: Link[]) => {
    const known = new Set(ids);
    return links
        .map((link, index) => ({ ...link, index }))
        .filter(
            ({ source, target }) =>
                source !== target && known.has(source) && known.has(target),
        );
};

/**
 * 哪几条连线是往回走的，也就是不断开就会成环的。步骤本来就按先后列出，
 * 所以环断在指向前面的那条上；几条都能断时先断跨得最远的，那多半是收尾的回路。
 */
export function backward(ids: string[], links: Link[]): Set<number> {
    const place = new Map(ids.map((id, i) => [id, i]));
    const jump = (i: number) =>
        place.get(links[i].source)! - place.get(links[i].target)!;
    const back = new Set<number>();
    /** 顺着还没断开的连线，从 from 走得到 to */
    const leads = (from: string, to: string): boolean => {
        const seen = new Set([from]);
        for (const id of seen)
            links.forEach((link, i) => {
                if (link.source === id && !back.has(i)) seen.add(link.target);
            });
        return seen.has(to);
    };
    const loops = (i: number) => leads(links[i].target, links[i].source);
    const turning = links.map((_, i) => i).filter((i) => jump(i) > 0);
    for (const i of turning.sort((a, b) => jump(b) - jump(a)))
        if (loops(i)) back.add(i);
    // 后来断开的可能已经解开了先前的环。多断的那条反过来画又会成环，所以逐条接回去试
    for (const i of [...back].reverse()) {
        back.delete(i);
        if (loops(i)) back.add(i);
    }
    return back;
}

/** 最长路径分层；没有来路的步骤挪到它第一个去处的前一层，免得拖出长线 */
export function layersOf(ids: string[], links: Link[]): Map<string, number> {
    const real = usable(ids, links);
    const back = backward(ids, real);
    const ahead = real.map((link, i) =>
        back.has(i) ? { source: link.target, target: link.source } : link,
    );
    const layer = new Map(ids.map((id) => [id, 0]));
    for (let round = 0; round < ids.length; round++) {
        let moved = false;
        for (const { source, target } of ahead) {
            const least = layer.get(source)! + 1;
            if (layer.get(target)! >= least) continue;
            layer.set(target, least);
            moved = true;
        }
        if (!moved) break;
    }
    const entered = new Set(ahead.map((link) => link.target));
    for (const id of ids) {
        const next = ahead.filter((link) => link.source === id);
        if (entered.has(id) || !next.length) continue;
        const nearest = Math.min(
            ...next.map((link) => layer.get(link.target)!),
        );
        layer.set(id, nearest - 1);
    }
    const first = Math.min(...layer.values());
    for (const id of ids) layer.set(id, layer.get(id)! - first);
    return layer;
}

function crossings(edges: [number, number][]): number {
    let count = 0;
    for (let a = 0; a < edges.length; a++)
        for (let b = a + 1; b < edges.length; b++)
            if ((edges[a][0] - edges[b][0]) * (edges[a][1] - edges[b][1]) < 0)
                count++;
    return count;
}

/** 来回扫几遍，每格排到邻居的平均位置上，留交叉最少的一次 */
export function arrange(rows: Cell[][], before: Near, after: Near): Cell[][] {
    const rank = new Map<string, number>();
    const rerank = (row: Cell[]) =>
        row.forEach((cell, i) => rank.set(cell.id, i));
    rows.forEach(rerank);
    const tangled = () =>
        rows.reduce((sum, row) => {
            const edges = row.flatMap((cell) =>
                (before.get(cell.id) ?? []).map((id): [number, number] => [
                    rank.get(id)!,
                    rank.get(cell.id)!,
                ]),
            );
            return sum + crossings(edges);
        }, 0);
    const keep = () => ({
        count: tangled(),
        rows: rows.map((row) => [...row]),
    });
    let best = keep();
    for (let sweep = 0; sweep < 12 && best.count; sweep++) {
        const near = sweep % 2 ? after : before;
        for (const row of sweep % 2 ? [...rows].reverse() : rows) {
            const want = new Map(
                row.map((cell, i) => {
                    const ids = near.get(cell.id) ?? [];
                    return [
                        cell.id,
                        ids.length ? mean(ids.map((id) => rank.get(id)!)) : i,
                    ];
                }),
            );
            row.sort((a, b) => want.get(a.id)! - want.get(b.id)!);
            rerank(row);
        }
        if (tangled() < best.count) best = keep();
    }
    return best.rows;
}

export const mean = (values: number[]) =>
    values.reduce((sum, value) => sum + value, 0) / values.length;
