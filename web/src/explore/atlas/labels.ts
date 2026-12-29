// 标签什么时候显示：布局定下时，给每个标签算好从多大比例起能放下，之后平移缩放
// 只比较当前比例，不再避让。因此不会闪，放大时不会少，来回缩放看到的总是同一批。
// 做法见 Been、Daiches、Yap（2006）：按先后逐个放，会和已放下的标签在某段比例里相撞，
// 就等过了那一段再出现。为了多写出几个名字，先让大家的短名都放好，再轮流换成更详细的
// 写法；每一轮里，此刻就放得下的先放，要等放大以后的后放。
// 「比例」是每单位世界坐标的像素数。

import { createCells } from "./cells";
import type { Box } from "./lenses";
import { AIR } from "./seats";

/** 标签的一种写法：短名、全名或小卡片 */
export interface Form {
    w: number;
    h: number;
    /** 依次试的位置：左上角相对锚点的偏移，像素；第三项越大越不想用 */
    spots: readonly (readonly [x: number, y: number, handicap?: number])[];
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
    /** 选中的：别人都给它让位；有自己的底衬，盖住退后的点也读得清 */
    solid?: boolean;
    /** 全图时就该有的：最先放，宁可压着线也不等 */
    early?: boolean;
    /**
     * 岛名：可以挨着点写，别的字离它远一点（AIR）。不是非写不可时最后才放，别的字能不压
     * 它就不压；放大到要和别人撞上时退场
     */
    yields?: boolean;
    /** 只写在这个范围里；缺省是镜头走得到的整个范围 */
    within?: Box;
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
    /** 线上的点：能让就让，见 PATIENCE */
    soft?: boolean;
    /** 没有选中、已经退后的点 */
    faint?: boolean;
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
    /** 除了 GAP，别的字左右、上下还要离它多远 */
    more: readonly [number, number];
    /** 第几个标签的；点没有 */
    label?: number;
    soft?: boolean;
    faint?: boolean;
}

/** 标签之间留的空隙 */
const GAP = 4;
/** 字的两头、上下离别人的点再远一点，比离自己的点远一倍以上，才看得出名字是谁的 */
const STRANGER = [7, 4] as const;
/** 平时宁可等到放大这么多倍再写，也不压在线上；此刻就要看得见的反过来 */
const PATIENCE = 1.6;
/** 压着线的一小段，有多不想要这个位置 */
const PRESSED = 0.03;

/**
 * 两个框在一个方向上重叠的比例区间；从不重叠时是空区间。d 是两个锚点差多少（世界坐标），
 * o 是中心各自偏离锚点的差，reach 是半宽之和，像素
 */
export function clash(d: number, o: number, reach: number): [number, number] {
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
 * 的范围，靠边的标签翻到里侧，不会伸出去。now 是有焦点时画面停在的比例：名字此刻就要
 * 看得见，宁可压线也不等。返回每个标签的各段，放不下的为空。
 */
export function plan(
    labels: readonly Label[],
    dots: readonly Dot[],
    floor: number,
    ceiling: number,
    frame: Box = [-Infinity, -Infinity, Infinity, Infinity],
    now?: number,
): Slot[][] {
    const blocks = createCells<Block>(0.08);
    let widest = 0;
    let tallest = 0;
    const put = (block: Block): Block => {
        blocks.add(block, { x: block.x, y: block.y, w: 0, h: 0 });
        const [across, down] = block.more;
        widest = Math.max(widest, Math.abs(block.ox) + block.hw + across);
        tallest = Math.max(tallest, Math.abs(block.oy) + block.hh + down);
        return block;
    };
    /** 每个标签自己的点有多大 */
    const radius = new Map<number, number>();
    for (const { x, y, r, own = -1, soft, faint } of dots) {
        if (own >= 0) radius.set(own, r);
        put({
            x,
            y,
            ox: 0,
            oy: 0,
            hw: r,
            hh: r,
            from: 0,
            to: Infinity,
            own,
            more: soft ? [0, 0] : STRANGER,
            soft,
            faint,
        });
    }

    const blockOf = (
        label: number,
        { w, h, spots }: Form,
        spot: number,
    ): Block => {
        const { x, y, to = Infinity, own = -1, yields } = labels[label];
        const [left, top] = spots[spot];
        const [ox, oy] = [left + w / 2, top + h / 2];
        return {
            x,
            y,
            ox,
            oy,
            hw: w / 2,
            hh: h / 2,
            from: 0,
            to,
            own,
            more: yields ? [AIR - GAP, AIR - GAP] : [0, 0],
            label,
        };
    };
    /** 从哪个比例起，这一处整个在范围之内 */
    const insideFrom = ({ x, y, ox, oy, hw, hh, label }: Block): number => {
        const [left, top, right, bottom] = labels[label!].within ?? frame;
        return Math.max(
            fitsFrom(hw - ox, x - left),
            fitsFrom(hh - oy, y - top),
            fitsFrom(hw + ox, right - x),
            fitsFrom(hh + oy, bottom - y),
        );
    };
    /**
     * 这一处从哪个比例起、到哪个比例为止不压到任何东西。across 时压着线也行，第三项是
     * soon 时压住多少。
     */
    const clear = (
        mine: Block,
        from: number,
        soon: number,
        across: boolean,
    ): [number, number, number] => {
        const { solid, yields } = labels[mine.label!];
        const point = radius.get(mine.own);
        let start = Math.max(from, insideFrom(mine));
        let end = mine.to;
        let pressed = 0;
        const rx = (Math.abs(mine.ox) + mine.hw + widest + GAP) / from;
        const ry = (Math.abs(mine.oy) + mine.hh + tallest + GAP) / from;
        blocks.visit(
            { x: mine.x - rx, y: mine.y - ry, w: rx * 2, h: ry * 2 },
            (other) => {
                if (
                    other.label === mine.label ||
                    (other.own === mine.own && mine.own >= 0) ||
                    (solid && other.faint)
                )
                    return;
                // 自己的点被别的字盖住时，名字也不写，免得找不到它是谁的
                if (
                    point !== undefined &&
                    other.label !== undefined &&
                    !solid
                ) {
                    const across = clash(
                        mine.x - other.x,
                        -other.ox,
                        other.hw + point,
                    );
                    const down = clash(
                        mine.y - other.y,
                        -other.oy,
                        other.hh + point,
                    );
                    if (Math.max(across[0], down[0], other.from) <= start)
                        start = Math.max(
                            start,
                            Math.min(across[1], down[1], other.to),
                        );
                }
                const dot = other.label === undefined;
                const close = yields && dot;
                const [ax, bx] = clash(
                    mine.x - other.x,
                    mine.ox - other.ox,
                    mine.hw + other.hw + (close ? -2 : GAP + other.more[0]),
                );
                const [ay, by] = clash(
                    mine.y - other.y,
                    mine.oy - other.oy,
                    mine.hh + other.hh + (close ? -2 : GAP + other.more[1]),
                );
                const a = Math.max(ax, ay, other.from);
                const b = Math.min(bx, by, other.to);
                if (a >= b || a >= mine.to) return;
                if (across && other.soft) {
                    if (a <= soon && b > soon) pressed += PRESSED;
                    return;
                }
                if (yields && a > soon) end = Math.min(end, a);
                else start = Math.max(start, b);
                return start >= ceiling;
            },
        );
        return [start, end, pressed];
    };

    const slots: Slot[][] = labels.map(() => []);
    /** 每个标签最近放下的一种写法，换写法时它到此为止 */
    const latest: Block[] = [];
    /** prompt 时只放此刻就放得下的；全图时就该有的以外，也不压线 */
    const place = (label: number, index: number, prompt: boolean) => {
        const { forms, solid, early, to = Infinity } = labels[label];
        const form = forms[index];
        /** 压住别人也要写的只有最短的写法，展开成更长的照样要等放得下 */
        const must = labels[label].must && !index;
        /** 此刻就要看得见 */
        const urgent = early || now !== undefined;
        const last = slots[label].at(-1);
        const from = Math.max(form.from, floor, last?.from ?? 0);
        const soon = Math.max(from, now ?? floor);
        let best = { spot: 0, from: Infinity, to, cost: Infinity };
        form.spots.forEach(([, , handicap = 0], spot) => {
            const weigh = (
                [from, to, pressed]: [number, number, number],
                crossing: boolean,
            ) => {
                const late = from > soon * 1.001;
                // 只有一处可写的，线从底下过也写
                const cross = crossing && form.spots.length > 1;
                const cost =
                    Math.max(1, from / soon) *
                    ((urgent ? late : cross) ? PATIENCE : 1) *
                    (cross ? 1 + pressed : 1) *
                    (1 + handicap) *
                    // 别的都一样时，留在原来那一侧
                    (last && spot !== last.spot ? 1.01 : 1);
                if (cost < best.cost) best = { spot, from, to, cost };
            };
            const mine = blockOf(label, form, spot);
            const open = clear(mine, from, soon, true);
            if (open[0] >= ceiling) return;
            const dry = clear(mine, open[0], soon, false);
            weigh(open, dry[0] > open[0]);
            if (dry[0] > open[0]) weigh(dry, false);
        });
        const waits = early ? best.from > soon * 1.001 : best.cost > 1.02;
        if (prompt && !must && !solid && waits) return;
        // 非写不可的，哪一侧都挤时取最早腾出来的那一侧
        const start = must ? from : best.from;
        const end = must ? to : best.to;
        if (start >= Math.min(end, ceiling)) return;
        if (last) last.to = latest[label].to = start;
        slots[label].push({
            form: index,
            spot: best.spot,
            from: start,
            to: end,
        });
        latest[label] = put({
            ...blockOf(label, form, best.spot),
            from: start,
            to: end,
        });
    };
    /** 轮流放好这几个标签的每种写法 */
    const settle = (group: number[]) => {
        const most = Math.max(
            0,
            ...group.map((label) => labels[label].forms.length),
        );
        for (let index = 0; index < most; index++)
            for (const prompt of [true, false])
                for (const label of group)
                    if (
                        index < labels[label].forms.length &&
                        slots[label].at(-1)?.form !== index
                    )
                        place(label, index, prompt);
    };
    // 非写不可的先把每种写法都占好，别的字才知道往后也要让开；让位的占一块虚的，
    // 等别人都放好再说
    const [musts, rest, late]: number[][] = [[], [], []];
    labels.forEach(({ yields, must }, label) =>
        (must ? musts : yields ? late : rest).push(label),
    );
    for (const label of late)
        put({ ...blockOf(label, labels[label].forms[0], 0), soft: true });
    for (const label of musts) place(label, 0, false);
    for (const label of rest) if (labels[label].early) place(label, 0, true);
    for (const group of [musts, rest, late]) settle(group);
    return slots.map((list) => list.filter(({ from, to }) => from < to));
}
