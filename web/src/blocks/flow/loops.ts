// 往回走的连线怎样绕：从图的哪一边、走第几条道、两头接在节点的哪里。

import type { Cell } from "./rank";

/** 道离它绕过的节点多远；道与道之间至少隔多远 */
const FIRST = 18;
const LANE = 12;
/** 里面那条道上有字时，外面的道离字多远 */
const CLEAR = 5;
/** 同一侧接着几条线时，相邻两条错开多少 */
const PORT = 9;

/** 1 是图的右边（横排时是下边），-1 是另一边 */
type Side = 1 | -1;
export interface Loop {
    source: string;
    target: string;
    /** 连线上的字从线上向一侧伸出多少，没有字时为 0 */
    reach: number;
}
/** 一头怎样接上节点 */
export interface Port {
    /** 从侧面接。那一侧还有别的节点时为假，先从层与层之间的空里穿出去 */
    clear: boolean;
    /** 从侧面接时，离节点中线多远；否则是在那道空里的位置，0–1 */
    at: number;
}
export interface Detour {
    side: Side;
    /** 那条道横过来的位置，与 middle 用同一把尺子 */
    lane: number;
    leave: Port;
    enter: Port;
}
export interface Detours {
    /** 与传入的回路一一对应 */
    each: Detour[];
    /** 有线穿过的那几道层间空要加宽多少；首尾两道是第一层之前和最后一层之后 */
    extra: number[];
    /** 连同线上的字，横过来占到哪里 */
    edges: number[];
}

export function detours(
    loops: Loop[],
    rows: Cell[][],
    layer: Map<string, number>,
    middle: Map<string, number>,
): Detours {
    const last = rows.length;
    const beyond = (id: string, side: Side): Cell[] => {
        const row = rows[layer.get(id)!];
        const at = row.findIndex((cell) => cell.id === id);
        return side > 0 ? row.slice(at + 1) : row.slice(0, at);
    };
    const clear = (id: string, side: Side) =>
        beyond(id, side).every((cell) => cell.dummy);
    /** 层与层之间的空：第几道就在第几层之前 */
    const gapOf = (id: string, leaving: boolean) =>
        layer.get(id)! + (leaving ? 1 : 0);
    /** 从这一侧绕有多别扭。被别的节点挡住时要穿层间的空，那里有顺着走的线和字，
     *  最前和最后两道是空的，好走一些；压过一条长线不算什么 */
    const awkward = ({ source, target }: Loop, side: Side): number => {
        const ends = [
            { id: source, gap: gapOf(source, true) },
            { id: target, gap: gapOf(target, false) },
        ];
        return ends.reduce((sum, { id, gap }) => {
            const outside = gap === 0 || gap === last;
            const blocked = clear(id, side) ? 0 : outside ? 40 : 100;
            return sum + blocked + beyond(id, side).length;
        }, 0);
    };

    const plans = loops.map((loop) => {
        const side: Side = awkward(loop, 1) <= awkward(loop, -1) ? 1 : -1;
        const leaves = clear(loop.source, side);
        const enters = clear(loop.target, side);
        const from = layer.get(loop.target)!;
        const to = layer.get(loop.source)!;
        // 离它绕过的那几层最远的一格再远一点
        const outer = Math.max(
            ...rows
                .slice(from, to + 1)
                .flat()
                .map((cell) => side * middle.get(cell.id)! + cell.cross / 2),
        );
        return {
            ...loop,
            side,
            leaves,
            enters,
            // 在道上占的一段，按层计；从空里穿出去的，起止落在两层之间
            from: from - (enters ? 0 : 0.5),
            to: to + (leaves ? 0 : 0.5),
            /** 往外多远，两侧都以朝外为正 */
            out: outer + FIRST,
            placed: false,
        };
    });
    type Plan = (typeof plans)[number];
    // 短的在里、长的在外，线就不会互相穿过；前后错开的可以共用一条道
    const length = (plan: Plan) => plan.to - plan.from;
    for (const plan of [...plans].sort((a, b) => length(a) - length(b))) {
        const inside = plans.filter(
            (other) =>
                other.placed &&
                other.side === plan.side &&
                other.from < plan.to &&
                plan.from < other.to,
        );
        plan.out = Math.max(
            plan.out,
            ...inside.map(
                (other) => other.out + Math.max(LANE, other.reach + CLEAR),
            ),
        );
        plan.placed = true;
    }

    /** 接在同一处的几头排开：往前走的在上、从后面来的在下，彼此不穿过 */
    const ends = plans
        .flatMap((plan) => [
            { plan, id: plan.source, leaving: true, clear: plan.leaves },
            { plan, id: plan.target, leaving: false, clear: plan.enters },
        ])
        .sort((a, b) =>
            a.leaving === b.leaving
                ? (a.plan.out - b.plan.out) * (a.leaving ? 1 : -1)
                : a.leaving
                  ? -1
                  : 1,
        );
    type End = (typeof ends)[number];
    const through = (gap: number) =>
        ends.filter(
            ({ id, leaving, clear }) => !clear && gapOf(id, leaving) === gap,
        );
    const portOf = (end: End): Port => {
        const group = end.clear
            ? ends.filter(
                  ({ id, clear, plan }) =>
                      clear && id === end.id && plan.side === end.plan.side,
              )
            : through(gapOf(end.id, end.leaving));
        const at = group.indexOf(end);
        if (!end.clear)
            return { clear: false, at: (at + 1) / (group.length + 1) };
        const size = rows[layer.get(end.id)!].find(
            (cell) => cell.id === end.id,
        )!.main;
        const each = Math.min(PORT, (size - 16) / group.length);
        return { clear: true, at: (at - (group.length - 1) / 2) * each };
    };
    const find = (plan: Plan, leaving: boolean) =>
        ends.find((end) => end.plan === plan && end.leaving === leaving)!;
    return {
        each: plans.map((plan) => ({
            side: plan.side,
            lane: plan.side * plan.out,
            leave: portOf(find(plan, true)),
            enter: portOf(find(plan, false)),
        })),
        extra: Array.from({ length: last + 1 }, (_, gap) => {
            const count = through(gap).length;
            const outside = gap === 0 || gap === last;
            return count && LANE * (count + (outside ? 1 : 0));
        }),
        edges: plans.map(
            ({ side, out, reach }) => side * (out + Math.max(6, reach)),
        ),
    };
}
