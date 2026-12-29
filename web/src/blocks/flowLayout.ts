// 流程图的自动排版：分层、减少交叉、对齐，再给每条连线一条平滑的路径和写字的地方。
// 只算几何，不碰 DOM。沿流程方向的轴叫 main，横过来的轴叫 cross。

import { overlaps, textWidth, type Area } from "./plot";

export interface Box {
    id: string;
    /** 节点尺寸，按屏幕方向给出 */
    width: number;
    height: number;
}
export interface Link {
    source: string;
    target: string;
    label?: string;
}
export interface Placed extends Box {
    layer: number;
    /** 左上角 */
    x: number;
    y: number;
}
interface Point {
    x: number;
    y: number;
}
export interface Route {
    /** 在传入的连线里排第几 */
    index: number;
    path: string;
    /** 箭头尖的位置与朝向（度），朝右为 0 */
    head: Point & { angle: number };
    /** 连线上的字以哪里为中心 */
    label: Point;
    /** 往回走的连线，如反馈与梯度 */
    back: boolean;
}
export interface FlowLayout {
    nodes: Placed[];
    routes: Route[];
    /** 走一遍的顺序：先按层，再按层内位置 */
    order: string[];
    width: number;
    height: number;
    layers: number;
}
export interface FlowOptions {
    direction: "down" | "right";
    /** 层与层之间的空 */
    between: number;
    /** 同一层里相邻两个之间的空 */
    beside: number;
    /** 每一层至少占多高（或多宽），用来和旁注对齐 */
    least?: (layer: number) => number;
}

/** 箭头的长度，连线在它前面停下 */
const ARROW = 7;
/** 相差不到这么多的两端拉成一条直线，否则看着是画歪了 */
const SNAP = 12;
/** 往回走的线：离图多远，彼此隔多远，拐角多圆 */
const LANE = 12;
const CORNER = 9;

type Near = Map<string, string[]>;
/** 一格：节点，或长连线穿过中间层时占的窄位 */
interface Cell {
    id: string;
    main: number;
    cross: number;
    dummy: boolean;
}

const mean = (values: number[]) =>
    values.reduce((sum, value) => sum + value, 0) / values.length;

// ---------------------------------------------------------------- 分层

/** 找出会成环的连线，分层时把它们倒过来看 */
function backward(ids: string[], links: Link[]): Set<number> {
    const out = new Map<string, number[]>(ids.map((id) => [id, []]));
    links.forEach((link, i) => out.get(link.source)?.push(i));
    const state = new Map<string, "open" | "done">();
    const back = new Set<number>();
    const visit = (id: string) => {
        state.set(id, "open");
        for (const i of out.get(id)!) {
            const next = links[i].target;
            if (state.get(next) === "open") back.add(i);
            else if (!state.has(next)) visit(next);
        }
        state.set(id, "done");
    };
    // 从没有来路的节点出发，环才会断在回头的那条线上
    const entered = new Set(links.map((link) => link.target));
    for (const id of ids) if (!entered.has(id) && !state.has(id)) visit(id);
    for (const id of ids) if (!state.has(id)) visit(id);
    return back;
}

/** 两端都在、又不指向自己的连线 */
const usable = (ids: string[], links: Link[]) => {
    const known = new Set(ids);
    return links
        .map((link, index) => ({ ...link, index }))
        .filter(
            ({ source, target }) =>
                source !== target && known.has(source) && known.has(target),
        );
};

/** 最长路径分层；没有来路的节点挪到它第一个去处的前一层，免得拖出长线 */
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

// ---------------------------------------------------------------- 层内的先后

function crossings(edges: [number, number][]): number {
    let count = 0;
    for (let a = 0; a < edges.length; a++)
        for (let b = a + 1; b < edges.length; b++)
            if ((edges[a][0] - edges[b][0]) * (edges[a][1] - edges[b][1]) < 0)
                count++;
    return count;
}

/** 来回扫几遍，每格排到邻居的平均位置上，留交叉最少的一次 */
function arrange(rows: Cell[][], before: Near, after: Near): Cell[][] {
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

// ---------------------------------------------------------------- 横向对齐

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
function align(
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

// ---------------------------------------------------------------- 连线

interface Stop {
    main: number;
    cross: number;
}

/** 两站之间的曲线：两头都沿流程方向出入，与下面写出的贝塞尔曲线是同一条 */
const along = (a: Stop, b: Stop, t: number): Stop => ({
    main: a.main + (b.main - a.main) * (1.5 * t * (1 - t) + t ** 3),
    cross: a.cross + (b.cross - a.cross) * (3 - 2 * t) * t * t,
});

const STEPS = 20;
const sampled = <T>(at: (t: number) => T): T[] =>
    Array.from({ length: STEPS + 1 }, (_, i) => at(i / STEPS));

const LABEL_FONT = 11;
export const LABEL_HEIGHT = 16;
/** 连线上的字连同两侧留白占的宽度 */
export const labelWidth = (text: string) => textWidth(text, LABEL_FONT) + 10;

interface Track {
    label: string;
    /** 整条线上的点，供别的字避让 */
    line: Point[];
    /** 可以写字的一段 */
    open: Point[];
}

/** 给连线上的字找一处不压着节点、别的线和别的字的位置，尽量在中间 */
function placeWords(tracks: Track[], nodes: Placed[]): Point[] {
    const solid: Area[] = nodes.map(({ x, y, width, height }) => ({
        left: x,
        right: x + width,
        top: y,
        bottom: y + height,
    }));
    const words: Area[] = [];
    return tracks.map(({ label, open }, self) => {
        const middle = open[Math.floor(open.length / 2)];
        if (!label) return middle;
        const half = labelWidth(label) / 2;
        const areaOf = ({ x, y }: Point): Area => ({
            left: x - half,
            right: x + half,
            top: y - LABEL_HEIGHT / 2,
            bottom: y + LABEL_HEIGHT / 2,
        });
        const cost = (spot: Point, i: number): number => {
            const area = areaOf(spot);
            const hits = (others: Area[]) =>
                others.filter((other) => overlaps(area, other)).length;
            // 别的线被盖住多少，按压到的点数算
            const covered = tracks
                .flatMap(({ line }, other) => (other === self ? [] : line))
                .filter(
                    ({ x, y }) =>
                        x > area.left &&
                        x < area.right &&
                        y > area.top &&
                        y < area.bottom,
                ).length;
            return (
                hits(solid) * 1000 +
                hits(words) * 500 +
                covered * 4 +
                Math.abs(i / (open.length - 1) - 0.5)
            );
        };
        const costs = open.map(cost);
        const best = open[costs.indexOf(Math.min(...costs))];
        words.push(areaOf(best));
        return best;
    });
}

// ---------------------------------------------------------------- 合起来

export function layoutFlow(
    boxes: Box[],
    links: Link[],
    options: FlowOptions,
): FlowLayout {
    const ids = boxes.map((box) => box.id);
    const down = options.direction === "down";
    const real = usable(ids, links);
    const back = backward(ids, real);
    const layer = layersOf(ids, real);
    const count = Math.max(0, ...layer.values()) + 1;

    // 跨层的连线在中间每层放一个窄格，节点会给它让出位置
    const loose: Cell[][] = Array.from({ length: count }, () => []);
    for (const { id, width, height } of boxes)
        loose[layer.get(id)!].push({
            id,
            main: down ? height : width,
            cross: down ? width : height,
            dummy: false,
        });
    const chains = real.map(({ source, target }, i) => {
        if (back.has(i)) return [];
        const chain = [source];
        for (let at = layer.get(source)! + 1; at < layer.get(target)!; at++) {
            const id = `\u0000${i}:${at}`;
            loose[at].push({ id, main: 0, cross: 10, dummy: true });
            chain.push(id);
        }
        return [...chain, target];
    });
    const before: Near = new Map();
    const after: Near = new Map();
    const link = (near: Near, from: string, to: string) =>
        near.set(from, [...(near.get(from) ?? []), to]);
    for (const chain of chains)
        chain.slice(1).forEach((id, i) => {
            link(after, chain[i], id);
            link(before, id, chain[i]);
        });
    const rows = arrange(loose, before, after);
    const middle = align(rows, before, after, options.beside);

    // 沿流程方向：每层取最厚的一格
    const depth = rows.map((row, i) =>
        Math.max(0, options.least?.(i) ?? 0, ...row.map((cell) => cell.main)),
    );
    const start: number[] = [];
    depth.reduce((sum, value, i) => {
        start[i] = sum;
        return sum + value + options.between;
    }, 0);
    const cells = rows.flat();
    const low = Math.min(
        ...cells.map((cell) => middle.get(cell.id)! - cell.cross / 2),
    );
    // 取整后同一条直线两端仍在同一像素上
    const crossOf = (id: string) => Math.round(middle.get(id)! - low);
    const breadth = Math.max(
        ...cells.map((cell) => crossOf(cell.id) + cell.cross / 2),
    );
    const at = ({ main, cross }: Stop): Point =>
        down ? { x: cross, y: main } : { x: main, y: cross };

    const nodes: Placed[] = rows.flatMap((row, i) =>
        row
            .filter((cell) => !cell.dummy)
            .map((cell) => ({
                id: cell.id,
                layer: i,
                width: down ? cell.cross : cell.main,
                height: down ? cell.main : cell.cross,
                ...at({
                    main: start[i] + (depth[i] - cell.main) / 2,
                    cross: crossOf(cell.id) - cell.cross / 2,
                }),
            })),
    );
    const spans = new Map(
        nodes.map((node) => [
            node.id,
            {
                from: down ? node.y : node.x,
                to: down ? node.y + node.height : node.x + node.width,
                side: down ? node.x + node.width : node.y + node.height,
            },
        ]),
    );

    const f = (value: number) => Number(value.toFixed(1));
    const point = (stop: Stop) => {
        const { x, y } = at(stop);
        return `${f(x)} ${f(y)}`;
    };

    /** 顺着流程走：只在层与层之间拐弯，穿过中间层时走直线，不会擦到旁边的节点 */
    const forward = (chain: string[]) => {
        const stops = chain.flatMap((id, k): Stop[] => {
            const cross = crossOf(id);
            if (k === 0) return [{ main: spans.get(id)!.to, cross }];
            if (k === chain.length - 1)
                return [{ main: spans.get(id)!.from - ARROW, cross }];
            const row = layer.get(chain[0])! + k;
            return [
                { main: start[row], cross },
                { main: start[row] + depth[row], cross },
            ];
        });
        const legs = stops.slice(1).map((stop, k) => [stops[k], stop] as const);
        const path = legs.map(([a, b]) => {
            if (a.cross === b.cross) return `L${point(b)}`;
            const bend = (b.main - a.main) / 2;
            const out = { main: a.main + bend, cross: a.cross };
            const into = { main: b.main - bend, cross: b.cross };
            return `C${point(out)} ${point(into)} ${point(b)}`;
        });
        const line = legs.flatMap(([a, b]) =>
            sampled((t) => at(along(a, b, t))),
        );
        const end = stops[stops.length - 1];
        return {
            path: `M${point(stops[0])}${path.join("")}`,
            head: {
                ...at({ main: end.main + ARROW, cross: end.cross }),
                angle: down ? 90 : 0,
            },
            line,
            open: line.slice(
                Math.round(line.length * 0.15),
                Math.round(line.length * 0.85),
            ),
        };
    };

    /** 往回走：绕到图外侧的一条道上。外侧有别的节点挡着时，先从层间的空里穿出去 */
    const around = (source: string, target: string, lane: number) => {
        const outer = (id: string) =>
            rows[layer.get(id)!].filter((cell) => !cell.dummy).at(-1)!.id ===
            id;
        const [a, b] = [spans.get(source)!, spans.get(target)!];
        const mid = (span: { from: number; to: number }) =>
            (span.from + span.to) / 2;
        const leave: Stop[] = outer(source)
            ? [
                  { main: mid(a), cross: a.side },
                  { main: mid(a), cross: lane },
              ]
            : [
                  { main: a.to, cross: crossOf(source) },
                  { main: a.to + LANE, cross: crossOf(source) },
                  { main: a.to + LANE, cross: lane },
              ];
        const inside = !outer(target);
        const enter: Stop[] = inside
            ? [
                  { main: b.from - LANE - ARROW, cross: lane },
                  { main: b.from - LANE - ARROW, cross: crossOf(target) },
                  { main: b.from - ARROW, cross: crossOf(target) },
              ]
            : [
                  { main: mid(b), cross: lane },
                  { main: mid(b), cross: b.side + ARROW },
              ];
        const stops = [...leave, ...enter];
        const [from, to] = [leave.at(-1)!, enter[0]];
        const run = (t: number) =>
            at({ main: from.main + (to.main - from.main) * t, cross: lane });
        const tip = inside
            ? { main: b.from, cross: crossOf(target) }
            : { main: mid(b), cross: b.side };
        return {
            path: rounded(stops, point),
            head: {
                ...at(tip),
                angle: inside ? (down ? 90 : 0) : down ? 180 : -90,
            },
            line: sampled(run),
            open: sampled(run).slice(4, -4),
        };
    };

    let loops = 0;
    const drawn = real.map(({ source, target }, i) =>
        back.has(i)
            ? around(source, target, breadth + 6 + ++loops * LANE)
            : forward(chains[i]),
    );
    const words = placeWords(
        drawn.map(({ line, open }, i) => ({
            label: real[i].label ?? "",
            line,
            open,
        })),
        nodes,
    );
    const across = breadth + (loops ? 12 + loops * LANE : 0);
    const length = start[count - 1] + depth[count - 1];
    return {
        nodes,
        routes: drawn.map(({ path, head }, i) => ({
            index: real[i].index,
            path,
            head,
            label: words[i],
            back: back.has(i),
        })),
        order: nodes.map((node) => node.id),
        width: down ? across : length,
        height: down ? length : across,
        layers: count,
    };
}

/** 横平竖直的折线，拐角磨圆 */
function rounded(stops: Stop[], point: (stop: Stop) => string): string {
    const toward = (from: Stop, to: Stop): Stop => {
        const span = Math.hypot(to.main - from.main, to.cross - from.cross);
        const by = Math.min(CORNER, span / 2) / (span || 1);
        return {
            main: from.main + (to.main - from.main) * by,
            cross: from.cross + (to.cross - from.cross) * by,
        };
    };
    return stops
        .map((stop, i) => {
            if (!i) return `M${point(stop)}`;
            const next = stops[i + 1];
            if (!next) return `L${point(stop)}`;
            const [into, out] = [
                toward(stop, stops[i - 1]),
                toward(stop, next),
            ];
            return `L${point(into)}Q${point(stop)} ${point(out)}`;
        })
        .join("");
}
