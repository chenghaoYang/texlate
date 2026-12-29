// 流程图的自动排版：分层、对齐，再给每条连线一条平滑的路径和写字的地方。
// 只算几何，不碰 DOM。沿流程方向的轴叫 main，横过来的轴叫 cross。

import { align } from "./align";
import { detours, type Detour } from "./loops";
import {
    arrange,
    backward,
    layersOf,
    usable,
    type Cell,
    type Link,
    type Near,
} from "./rank";
import { LABEL_HEIGHT, labelWidth, placeWords, type Point } from "./words";

export interface Box {
    id: string;
    /** 节点尺寸，按屏幕方向给出 */
    width: number;
    height: number;
}
export interface Placed extends Box {
    layer: number;
    /** 左上角 */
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
    /** 第一层从哪里开始；有线要从它前面绕进来时不为 0 */
    lead: number;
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
/** 往回走的线拐角多圆 */
const CORNER = 9;
/** 往回走的线和顺着走的线接在节点的同一边时，两者错开多少 */
const ASIDE = 14;

interface Stop {
    main: number;
    cross: number;
}

/** 两站之间的曲线：两头都沿流程方向出入，与下面写出的贝塞尔曲线是同一条 */
const along = (a: Stop, b: Stop, t: number): Stop => ({
    main: a.main + (b.main - a.main) * (1.5 * t * (1 - t) + t ** 3),
    cross: a.cross + (b.cross - a.cross) * (3 - 2 * t) * t * t,
});
const straight = (a: Stop, b: Stop, t: number): Stop => ({
    main: a.main + (b.main - a.main) * t,
    cross: a.cross + (b.cross - a.cross) * t,
});

const STEPS = 20;
const sampled = <T>(at: (t: number) => T): T[] =>
    Array.from({ length: STEPS + 1 }, (_, i) => at(i / STEPS));
/** 写字只用中间这一段，离两头的节点和拐角远一点 */
const inner = <T>(points: T[]): T[] => points.slice(3, -3);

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

    const loops = [...back];
    const { each, extra, edges } = detours(
        loops.map((i) => {
            const { source, target, label } = real[i];
            const reach = down ? labelWidth(label ?? "") : LABEL_HEIGHT;
            return { source, target, reach: label ? reach / 2 : 0 };
        }),
        rows,
        layer,
        middle,
    );

    // 沿流程方向：每层取最厚的一格
    const depth = rows.map((row, i) =>
        Math.max(0, options.least?.(i) ?? 0, ...row.map((cell) => cell.main)),
    );
    // 横排时各列要和下面的说明对齐，本来就宽，不再加
    const spaces = extra.map((more, gap) =>
        gap === 0 || gap === count ? more : options.between + (down ? more : 0),
    );
    const start: number[] = [];
    const length = depth.reduce((sum, value, i) => {
        start[i] = sum + spaces[i];
        return start[i] + value;
    }, 0);
    /** 第几层之前的那道空里的一处 */
    const within = (gap: number, share: number): number =>
        gap === count
            ? length + spaces[gap] * share
            : start[gap] - spaces[gap] * (1 - share);

    const reached = [
        ...rows
            .flat()
            .flatMap(({ id, cross }) =>
                [-1, 1].map((side) => middle.get(id)! + (side * cross) / 2),
            ),
        ...edges,
    ];
    const low = Math.min(...reached);
    // 取整后同一条直线两端仍在同一像素上
    const shifted = (cross: number) => Math.round(cross - low);
    const crossOf = (id: string) => shifted(middle.get(id)!);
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
        nodes.map(({ id, x, y, width, height }) => [
            id,
            down
                ? { from: y, to: y + height, low: x, high: x + width }
                : { from: x, to: x + width, low: y, high: y + height },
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
        const lines = legs.map(([a, b]) => sampled((t) => at(along(a, b, t))));
        const end = stops[stops.length - 1];
        return {
            path: `M${point(stops[0])}${path.join("")}`,
            head: {
                ...at({ main: end.main + ARROW, cross: end.cross }),
                angle: down ? 90 : 0,
            },
            line: lines.flat(),
            open: inner(lines[0]),
        };
    };

    /** 往回走：横平竖直地绕到图外侧的一条道上 */
    const around = (
        source: string,
        target: string,
        { side, lane, leave, enter }: Detour,
    ) => {
        const [a, b] = [spans.get(source)!, spans.get(target)!];
        const mid = ({ from, to }: { from: number; to: number }) =>
            (from + to) / 2;
        const edge = side > 0 ? "high" : "low";
        const track = shifted(lane);
        const aside = (id: string, other: Near) =>
            crossOf(id) + (other.has(id) ? side * ASIDE : 0);
        const out = aside(source, after);
        const into = aside(target, before);
        const first = leave.clear
            ? mid(a) + leave.at
            : within(layer.get(source)! + 1, leave.at);
        const last = enter.clear
            ? mid(b) + enter.at
            : within(layer.get(target)!, enter.at);
        const stops: Stop[] = [
            ...(leave.clear
                ? [{ main: first, cross: a[edge] }]
                : [
                      { main: a.to, cross: out },
                      { main: first, cross: out },
                  ]),
            { main: first, cross: track },
            { main: last, cross: track },
            ...(enter.clear
                ? [{ main: last, cross: b[edge] + side * ARROW }]
                : [
                      { main: last, cross: into },
                      { main: b.from - ARROW, cross: into },
                  ]),
        ];
        const tip = enter.clear
            ? { main: last, cross: b[edge] }
            : { main: b.from, cross: into };
        const sideways = down ? (side > 0 ? 180 : 0) : side * -90;
        const run = sampled((t) =>
            at({ main: first + (last - first) * t, cross: track }),
        );
        return {
            path: rounded(stops, point),
            head: {
                ...at(tip),
                angle: enter.clear ? sideways : down ? 90 : 0,
            },
            line: stops
                .slice(1)
                .flatMap((stop, k) =>
                    sampled((t) => at(straight(stops[k], stop, t))),
                ),
            open: inner(run),
        };
    };

    const drawn = real.map(({ source, target }, i) =>
        back.has(i)
            ? around(source, target, each[loops.indexOf(i)])
            : forward(chains[i]),
    );
    const words = placeWords(
        drawn.map(({ line, open }, i) => ({
            label: real[i].label ?? "",
            line,
            open,
            group: back.has(i) ? `\u0000${i}` : real[i].source,
        })),
        nodes.map(({ x, y, width, height }) => ({
            left: x,
            right: x + width,
            top: y,
            bottom: y + height,
        })),
    );
    const across = Math.ceil(Math.max(...reached) - low);
    const whole = length + spaces[count];
    return {
        nodes,
        routes: drawn.map(({ path, head: tip }, i) => ({
            index: real[i].index,
            path,
            head: tip,
            label: words[i],
            back: back.has(i),
        })),
        order: nodes.map((node) => node.id),
        width: down ? across : whole,
        height: down ? whole : across,
        layers: count,
        lead: start[0],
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
