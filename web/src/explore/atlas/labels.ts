// 标签什么时候显示：布局定下时，给每个标签算好从多大比例起能放下，之后平移缩放
// 只比较当前比例，不再避让。因此不会闪，放大时不会少，来回缩放看到的总是同一批。
// 做法见 Been、Daiches、Yap（2006）：按先后逐个放，会和已放下的标签在某段比例里相撞，
// 就等过了那一段再出现。为了多写出几个名字，先让大家的短名都放好，再轮流换成更详细的
// 写法；每一轮里，此刻就放得下的先放，要等放大以后的后放。
// 「比例」是每单位世界坐标的像素数。

import { createCells, type Rect } from "./cells";
import type { Box } from "./lenses";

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
    /** 离别的字左右、上下至少多远，像素；两块字要的不一样时按大的。缺省 GAP */
    apart?: readonly [number, number];
    /**
     * 岛名：可以挨着点写。不是非写不可时最后才放，别的字能不压它就不压；放大到要和别人
     * 撞上时退场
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
    /** 别的字左右、上下至少离它多远 */
    apart: readonly [number, number];
    /** 第几个标签的；点没有 */
    label?: number;
    soft?: boolean;
    faint?: boolean;
}

/** 标签之间、字与线之间留的空隙 */
const GAP = [4, 4] as const;
/** 字的两头、上下离别人的点至少这么远，比离自己的点远一倍以上，才看得出名字是谁的 */
const STRANGER = [11, 8] as const;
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

/**
 * 从比例 from 起一直放大，这块字和四周 extra 像素会经过的地方，世界坐标。字的大小不变，
 * 放大时它向锚点收拢，所以是起初那一块连同锚点
 */
const sweep = (
    { x, y, ox, oy, hw, hh }: Block,
    from: number,
    extra: number,
): Rect => {
    const left = Math.min(0, ox - hw - extra) / from;
    const top = Math.min(0, oy - hh - extra) / from;
    return {
        x: x + left,
        y: y + top,
        w: Math.max(0, ox + hw + extra) / from - left,
        h: Math.max(0, oy + hh + extra) / from - top,
    };
};

/** 从锚点伸出 need 像素，到边界有 room 那么远（世界坐标）：放大到多少才放得下 */
const fitsFrom = (need: number, room: number): number =>
    need <= 0 ? 0 : room <= 0 ? Infinity : need / room;

/**
 * labels 已按先后排好。floor 是会用到的最小比例，ceiling 是最大比例；frame 是镜头走得到
 * 的范围，靠边的标签翻到里侧，不会伸出去。now 是有焦点时画面停在的比例：名字此刻就要
 * 看得见，宁可压线也不等。返回每个标签的各段，放不下的为空。
 * 上千个标签要排几十毫秒，所以每放一个就停一下，由调用方决定一帧做多少。
 */
export function* plan(
    labels: readonly Label[],
    dots: readonly Dot[],
    floor: number,
    ceiling: number,
    frame: Box = [-Infinity, -Infinity, Infinity, Infinity],
    now?: number,
): Generator<void, Slot[][]> {
    const blocks = createCells<Block>(0.08);
    const put = (block: Block): Block => {
        blocks.add(block, sweep(block, Math.max(block.from, floor), 0));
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
            apart: soft ? GAP : STRANGER,
            soft,
            faint,
        });
    }

    const blockOf = (
        label: number,
        { w, h, spots }: Form,
        spot: number,
    ): Block => {
        const { x, y, to = Infinity, own = -1, apart = GAP } = labels[label];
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
            apart,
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
    /** 离得再远就不用比了 */
    const reach = Math.max(
        STRANGER[0],
        ...labels.map(({ apart = GAP }) => apart[0]),
    );
    /**
     * 这一处哪段比例里不压到任何东西：open 允许压着线，dry 连线也不压；pressed 是 soon
     * 时压住了多少线
     */
    const clear = (mine: Block, from: number, soon: number) => {
        const { solid, yields } = labels[mine.label!];
        const point = radius.get(mine.own);
        const open = { from: Math.max(from, insideFrom(mine)), to: mine.to };
        const dry = { ...open };
        let pressed = 0;
        /** 自己的点在哪几段比例里被别的字盖住 */
        const covered: [number, number][] = [];
        blocks.visit(
            sweep(mine, from, Math.max(point ?? 0, reach)),
            (other) => {
                if (
                    other.label === mine.label ||
                    (other.own === mine.own && mine.own >= 0) ||
                    (solid && other.faint)
                )
                    return;
                const [dx, dy] = [mine.x - other.x, mine.y - other.y];
                const dot = other.label === undefined;
                if (point !== undefined && !dot && !solid) {
                    // 岛名把挨着的点也藏起来，见 veil.ts
                    const veils = labels[other.label!].yields;
                    const [a, b] = veils ? other.apart : [0, 0];
                    const across = clash(dx, -other.ox, other.hw + point + a);
                    const down = clash(dy, -other.oy, other.hh + point + b);
                    covered.push([
                        Math.max(across[0], down[0], other.from),
                        Math.min(across[1], down[1], other.to),
                    ]);
                }
                const apart = (axis: 0 | 1) =>
                    !dot
                        ? Math.max(mine.apart[axis], other.apart[axis])
                        : yields
                          ? -2
                          : other.apart[axis];
                const across = clash(
                    dx,
                    mine.ox - other.ox,
                    mine.hw + other.hw + apart(0),
                );
                const down = clash(
                    dy,
                    mine.oy - other.oy,
                    mine.hh + other.hh + apart(1),
                );
                const a = Math.max(across[0], down[0], other.from);
                const b = Math.min(across[1], down[1], other.to);
                if (a >= b || a >= mine.to) return;
                if (other.soft && a <= soon && b > soon) pressed += PRESSED;
                for (const one of other.soft ? [dry] : [open, dry])
                    if (yields && a > soon) one.to = Math.min(one.to, a);
                    else one.from = Math.max(one.from, b);
                return open.from >= ceiling;
            },
        );
        // 自己的点被盖住时，名字也不写，免得找不到它是谁的
        for (const one of [open, dry])
            for (let i = 0; i < covered.length; i++) {
                const [a, b] = covered[i];
                if (a > one.from || b <= one.from) continue;
                one.from = b;
                i = -1;
            }
        return { open, dry, pressed };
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
        for (const [spot, [, , handicap = 0]] of form.spots.entries()) {
            const weigh = (
                { from, to }: { from: number; to: number },
                pressed?: number,
            ) => {
                const late = from > soon * 1.001;
                const cross = pressed !== undefined;
                const cost =
                    Math.max(1, from / soon) *
                    ((urgent ? late : cross) ? PATIENCE : 1) *
                    (1 + (pressed ?? 0)) *
                    (1 + handicap) *
                    // 别的都一样时，留在原来那一侧
                    (last && spot !== last.spot ? 1.01 : 1);
                if (cost < best.cost) best = { spot, from, to, cost };
            };
            const mine = blockOf(label, form, spot);
            const { open, dry, pressed } = clear(mine, from, soon);
            // 只有一处可写的，线从底下过也写
            const crossing = dry.from > open.from && form.spots.length > 1;
            weigh(open, crossing ? pressed : undefined);
            if (crossing) weigh(dry);
            // 不会有更好的了
            if (best.cost <= 1) break;
        }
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
    function* settle(group: number[]) {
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
                    ) {
                        place(label, index, prompt);
                        yield;
                    }
    }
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
    for (const group of [musts, rest, late]) yield* settle(group);
    return slots.map((list) => list.filter(({ from, to }) => from < to));
}
