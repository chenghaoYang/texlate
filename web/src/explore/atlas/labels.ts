// 标签什么时候显示：布局定下时，给每个标签算好从多大比例起能放下，之后平移缩放
// 只比较当前比例，不再避让。因此不会闪，放大时不会少，来回缩放看到的总是同一批。
// 做法见 Been、Daiches、Yap（2006）：按先后逐个放，会和已放下的标签在某段比例里相撞，
// 就等过了那一段再出现。「比例」是每单位世界坐标的像素数。

import { createCells } from "./cells";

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
}

/** 标签之间留的空隙；上下层纸有透视差，也由它吸收 */
const GAP = 4;

/** 两个框在一个方向上重叠的比例区间；从不重叠时是空区间 */
function clash(d: number, o: number, reach: number): [number, number] {
    if (Math.abs(d) < 1e-9) return Math.abs(o) < reach ? [0, Infinity] : [1, 0];
    const a = (-reach - o) / d;
    const b = (reach - o) / d;
    return a < b ? [a, b] : [b, a];
}

/**
 * labels 已按先后排好；dots 是不能压住的点，own 与标签的 own 相同者除外。
 * floor 是会用到的最小比例，ceiling 是最大比例。返回每个标签的各段，放不下的为空。
 */
export function plan(
    labels: readonly Label[],
    dots: readonly { x: number; y: number; r: number; own: number }[],
    floor: number,
    ceiling: number,
): Slot[][] {
    const blocks = createCells<Block>(0.08);
    let widest = 0;
    let tallest = 0;
    const put = (block: Block) => {
        blocks.add(block, { x: block.x, y: block.y, w: 0, h: 0 });
        widest = Math.max(widest, Math.abs(block.ox) + block.hw);
        tallest = Math.max(tallest, Math.abs(block.oy) + block.hh);
    };
    for (const { x, y, r, own } of dots)
        put({ x, y, ox: 0, oy: 0, hw: r, hh: r, from: 0, to: Infinity, own });

    const blockOf = (
        label: Label,
        { w, h, spots }: Form,
        spot: number,
    ): Block => ({
        x: label.x,
        y: label.y,
        ox: spots[spot][0] + w / 2,
        oy: spots[spot][1] + h / 2,
        hw: w / 2,
        hh: h / 2,
        from: 0,
        to: label.to ?? Infinity,
        own: label.own ?? -1,
    });
    /** 从哪个比例起，这一处不再压到任何东西 */
    const clearFrom = (mine: Block, from: number): number => {
        let start = from;
        const rx = (Math.abs(mine.ox) + mine.hw + widest + GAP) / from;
        const ry = (Math.abs(mine.oy) + mine.hh + tallest + GAP) / from;
        blocks.visit(
            { x: mine.x - rx, y: mine.y - ry, w: rx * 2, h: ry * 2 },
            (other) => {
                if (other.own === mine.own && mine.own >= 0) return;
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

    return labels.map((label) => {
        const slots: Slot[] = [];
        const end = Math.min(label.to ?? Infinity, ceiling);
        let side = -1;
        label.forms.forEach((form, index) => {
            const from = Math.max(form.from, floor, slots.at(-1)?.from ?? 0);
            let best = { spot: 0, from: Infinity };
            form.spots.forEach((_, spot) => {
                const at = clearFrom(blockOf(label, form, spot), from);
                // 换写法时尽量留在原来那一侧
                if (at < best.from || (at === best.from && spot === side))
                    best = { spot, from: at };
            });
            // 非写不可的，哪一侧都挤时取最早腾出来的那一侧
            if (label.must) best.from = from;
            if (best.from >= end) return;
            const last = slots.at(-1);
            if (last) last.to = best.from;
            side = best.spot;
            slots.push({ form: index, ...best, to: label.to ?? Infinity });
        });
        const used = slots.filter((slot) => slot.from < slot.to);
        for (const { form, spot, from, to } of used)
            put({ ...blockOf(label, label.forms[form], spot), from, to });
        return used;
    });
}
