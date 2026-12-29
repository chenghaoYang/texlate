// 标签什么时候显示：布局定下时，给每个标签算好从多大比例起能放下，之后平移缩放
// 只比较当前比例，不再避让。因此不会闪，放大时不会少，来回缩放看到的总是同一批。
// 做法见 Been、Daiches、Yap（2006）：按先后逐个放，会和已放下的标签在某段比例里相撞，
// 就等过了那一段再出现。大家的短名都放好，才轮到换成更详细的写法，名字因此写得最多。
// 「比例」是每单位世界坐标的像素数。

import { createCells } from "./cells";
import type { Box } from "./lenses";

/** 标签的一种写法：短名、全名或小卡片 */
export interface Form {
    w: number;
    h: number;
    /** 依次试的位置：左上角相对锚点的偏移，像素 */
    spots: readonly (readonly [number, number])[];
    /** 从这个比例起才用它 */
    from: number;
}

export interface Label {
    /** 锚点，世界坐标 */
    x: number;
    y: number;
    /** 由简到详；放得下更详细的写法时换过去 */
    forms: readonly Form[];
    /** 到这个比例就退场 */
    to?: number;
    /** 自己的点不用避开 */
    own?: number;
    /** 压住别人也要显示 */
    must?: boolean;
}

/** 某种写法在一段比例里显示，用第几个位置 */
export interface Slot {
    form: number;
    spot: number;
    from: number;
    to: number;
}

/** 不能压住的点；own 与标签的 own 相同时不必避让 */
export interface Dot {
    x: number;
    y: number;
    r: number;
    own?: number;
    /** 线上的点：有别的地方可放就让开，实在没有才压上去 */
    soft?: boolean;
}

interface Block {
    x: number;
    y: number;
    /** 中心相对锚点的偏移与半宽、半高，像素 */
    ox: number;
    oy: number;
    hw: number;
    hh: number;
    from: number;
    to: number;
    own: number;
    /** 第几个标签的；点没有 */
    label?: number;
    soft?: boolean;
}

/** 标签之间留的空隙；上下层纸有透视差，也由它吸收 */
const GAP = 4;
/** 字的两头离别人的点再远一点，才看得出名字是谁的 */
const ASIDE = 7;

/** 两个框在一个方向上重叠的比例区间；从不重叠时是空区间 */
function clash(d: number, o: number, reach: number): [number, number] {
    if (Math.abs(d) < 1e-9) return Math.abs(o) < reach ? [0, Infinity] : [1, 0];
    const a = (-reach - o) / d;
    const b = (reach - o) / d;
    return a < b ? [a, b] : [b, a];
}

/** 从锚点伸出 need 像素，到边界有 room 那么远（世界坐标）：放大到多少才放得下 */
const fitsFrom = (need: number, room: number): number =>
    need <= 0 ? 0 : room <= 0 ? Infinity : need / room;

/**
 * labels 已按先后排好。floor 是会用到的最小比例，ceiling 是最大比例；frame 是镜头走得到
 * 的范围，靠边的标签翻到里侧，不会伸出去。返回每个标签的各段，放不下的为空。
 */
export function plan(
    labels: readonly Label[],
    dots: readonly Dot[],
    floor: number,
    ceiling: number,
    frame: Box = [-Infinity, -Infinity, Infinity, Infinity],
): Slot[][] {
    const blocks = createCells<Block>(0.08);
    let widest = 0;
    let tallest = 0;
    const put = (block: Block): Block => {
        blocks.add(block, { x: block.x, y: block.y, w: 0, h: 0 });
        widest = Math.max(widest, Math.abs(block.ox) + block.hw);
        tallest = Math.max(tallest, Math.abs(block.oy) + block.hh);
        return block;
    };
    for (const { x, y, r, own = -1, soft } of dots)
        put({
            x,
            y,
            ox: 0,
            oy: 0,
            hw: soft ? r : r + ASIDE,
            hh: r,
            from: 0,
            to: Infinity,
            own,
            soft,
        });

    const blockOf = (label: number, { w, h, spots }: Form, spot: number) => {
        const { x, y, to = Infinity, own = -1 } = labels[label];
        const [left, top] = spots[spot];
        const [ox, oy] = [left + w / 2, top + h / 2];
        return { x, y, ox, oy, hw: w / 2, hh: h / 2, from: 0, to, own, label };
    };
    /** 从哪个比例起，这一处整个在范围之内 */
    const insideFrom = ({ x, y, ox, oy, hw, hh }: Block): number =>
        Math.max(
            fitsFrom(hw - ox, x - frame[0]),
            fitsFrom(hh - oy, y - frame[1]),
            fitsFrom(hw + ox, frame[2] - x),
            fitsFrom(hh + oy, frame[3] - y),
        );
    /** 从哪个比例起，这一处不再压到任何东西；across 时不管线 */
    const clearFrom = (mine: Block, from: number, across: boolean): number => {
        let start = Math.max(from, insideFrom(mine));
        const rx = (Math.abs(mine.ox) + mine.hw + widest + GAP) / from;
        const ry = (Math.abs(mine.oy) + mine.hh + tallest + GAP) / from;
        blocks.visit(
            { x: mine.x - rx, y: mine.y - ry, w: rx * 2, h: ry * 2 },
            (other) => {
                if (
                    other.label === mine.label ||
                    (other.own === mine.own && mine.own >= 0) ||
                    (across && other.soft)
                )
                    return;
                const [ax, bx] = clash(
                    mine.x - other.x,
                    mine.ox - other.ox,
                    mine.hw + other.hw + GAP,
                );
                const [ay, by] = clash(
                    mine.y - other.y,
                    mine.oy - other.oy,
                    mine.hh + other.hh + GAP,
                );
                const a = Math.max(ax, ay, other.from);
                const b = Math.min(bx, by, other.to);
                if (a < b && a < mine.to) start = Math.max(start, b);
                return start >= ceiling;
            },
        );
        return start;
    };

    const slots: Slot[][] = labels.map(() => []);
    /** 每个标签最近放下的一种写法，换写法时它到此为止 */
    const latest: Block[] = [];
    const place = (label: number, index: number) => {
        const { forms, must, to = Infinity } = labels[label];
        const form = forms[index];
        const last = slots[label].at(-1);
        const from = Math.max(form.from, floor, last?.from ?? 0);
        let best = { spot: 0, from: Infinity, cost: Infinity };
        form.spots.forEach((_, spot) => {
            const mine = blockOf(label, form, spot);
            const at = clearFrom(mine, from, true);
            if (at > best.from) return;
            // 同样早时，先挑不压线的，再挑原来那一侧
            const cost =
                (clearFrom(mine, at, false) > at ? 2 : 0) +
                (last && spot !== last.spot ? 1 : 0);
            if (at < best.from || cost < best.cost)
                best = { spot, from: at, cost };
        });
        // 非写不可的，哪一侧都挤时取最早腾出来的那一侧
        const start = must ? from : best.from;
        if (start >= Math.min(to, ceiling)) return;
        if (last) last.to = latest[label].to = start;
        slots[label].push({ form: index, spot: best.spot, from: start, to });
        latest[label] = put({
            ...blockOf(label, form, best.spot),
            from: start,
        });
    };
    const most = Math.max(0, ...labels.map(({ forms }) => forms.length));
    for (let index = 0; index < most; index++)
        labels.forEach(({ forms }, label) => {
            if (index < forms.length) place(label, index);
        });
    return slots.map((list) => list.filter(({ from, to }) => from < to));
}
