// 地图标签的避让：每个标签在哪段比例里显示事先算好，之后缩放只比较比例。
import { describe, expect, it } from "vitest";
import {
    plan,
    type Dot,
    type Form,
    type Label,
    type Slot,
} from "../explore/atlas/labels";
import { AIR } from "../explore/atlas/seats";
import { veil } from "../explore/atlas/veil";
import { finish } from "./_atlas";

const FLOOR = 100;
const CEILING = 4000;

/** 写在锚点右侧或左侧的一行字 */
const line = (w: number, from = 0): Form => ({
    w,
    h: 16,
    spots: [
        [6, -8],
        [-6 - w, -8],
    ],
    from,
});
/** 只能写在右侧的一行字 */
const rightward = (w: number): Form => ({ ...line(w), spots: [[6, -8]] });
const label = (x: number, y: number, over: Partial<Label> = {}): Label => ({
    x,
    y,
    forms: [line(60)],
    ...over,
});
const dot = (x: number, y: number, over: Partial<Dot> = {}): Dot => ({
    x,
    y,
    r: 5,
    ...over,
});
const planned = (
    labels: Label[],
    dots: Dot[] = [],
    { frame, now }: { frame?: Label["within"]; now?: number } = {},
) => finish(plan(labels, dots, FLOOR, CEILING, frame, now));

/** 这个比例下显示的是哪一段 */
const at = (slots: Slot[], scale: number) =>
    slots.find(({ from, to }) => scale >= from && scale < to);
/** 它此刻盖住屏幕上哪一块 */
const rectOf = (
    { x, y, forms }: Label,
    { form, spot }: Slot,
    scale: number,
) => {
    const { w, h, spots } = forms[form];
    const [dx, dy] = spots[spot];
    return [x * scale + dx, y * scale + dy, w, h] as const;
};

describe("先后与等待", () => {
    it("先到的占住位置，后到的放大到不再相撞才出现，之后一直在", () => {
        const [first, second] = planned([
            label(0, 0),
            label(0.1, 0, { forms: [rightward(60)] }),
        ]);
        expect(first).toEqual([
            { form: 0, spot: 0, from: FLOOR, to: Infinity },
        ]);
        // 第一个伸到右边 66 像素处，再隔 4 像素的空
        expect(second[0].from).toBeCloseTo(64 / 0.1);
        expect(second.at(-1)!.to).toBe(Infinity);
    });

    it("换到另一侧就放得下时不等", () => {
        const [, second] = planned([label(0, 0), label(-0.02, 0)]);
        expect(second).toHaveLength(1);
        expect(second[0]).toMatchObject({ spot: 1, from: FLOOR });
    });

    it("放大多少倍都放不下的不写", () => {
        const same = label(0, 0, { forms: [rightward(60)] });
        expect(planned([same, same])[1]).toEqual([]);
    });

    it("大家的短名先放好，再轮流换成全名；换上时旧写法同时收起", () => {
        const forms = [rightward(20), rightward(200)];
        const [first, second] = planned([
            label(0, 0, { forms }),
            label(0.4, 0, { forms }),
        ]);
        // 第一个要是一上来就写全名，第二个便没有地方了
        expect(second[0].from).toBe(FLOOR);
        expect(first.map(({ form }) => form)).toEqual([0, 1]);
        expect(first[1].from).toBeGreaterThan(FLOOR);
        expect(first[0].to).toBe(first[1].from);
    });

    it("更详细的写法到了指定的比例才用", () => {
        const [slots] = planned([
            label(0, 0, { forms: [line(30), line(90, 800)] }),
        ]);
        expect(slots.map(({ form, from }) => [form, from])).toEqual([
            [0, FLOOR],
            [1, 800],
        ]);
    });

    it("到了该退场的比例就退场", () => {
        const [slots] = planned([label(0, 0, { to: 500 })]);
        expect(slots).toEqual([{ form: 0, spot: 0, from: FLOOR, to: 500 }]);
    });
});

describe("论文点与航线", () => {
    it("让开别人的点，不必让开自己的", () => {
        const own = { own: 1 };
        const [slots] = planned(
            [label(0, 0, own)],
            [dot(0, 0, own), dot(0.3, 0)],
        );
        expect(slots[0].spot).toBe(1);
    });

    // 右侧有一条线，左侧有一个点：左侧要放大才写得下
    const across = [dot(0.3, 0, { r: 1, soft: true }), dot(-0.7, 0, { r: 20 })];
    it("平时宁可等一等，也不写在线上", () => {
        const [slots] = planned([label(0, 0)], across);
        expect(slots[0]).toMatchObject({ spot: 1 });
        expect(slots[0].from).toBeGreaterThan(FLOOR);
    });

    it("要放大太多才让得开时，就写在线上", () => {
        const far = [across[0], dot(-0.5, 0, { r: 30 })];
        const [slots] = planned([label(0, 0)], far);
        expect(slots[0]).toMatchObject({ spot: 0, from: FLOOR });
    });

    it("有焦点时名字此刻就要看得见，压着线也写", () => {
        const [slots] = planned([label(0, 0)], across, { now: FLOOR });
        expect(at(slots, FLOOR)).toMatchObject({ spot: 0 });
    });

    it("只有一处可写的，线从底下过也写", () => {
        const only = label(0, 0, { forms: [rightward(60)] });
        expect(planned([only], across)[0][0].from).toBe(FLOOR);
    });

    it("有底衬的可以盖住退后的点，没有底衬的让开", () => {
        const faint = [dot(0.3, 0, { faint: true })];
        expect(planned([label(0, 0, { solid: true })], faint)[0][0].spot).toBe(
            0,
        );
        expect(planned([label(0, 0)], faint)[0][0].spot).toBe(1);
    });
});

describe("全图时就该有的", () => {
    const only = [rightward(60)];

    it("先于别的字放，后来的让它", () => {
        const [other, title] = planned([
            label(0, 0, { forms: only }),
            label(0, 0, { forms: only, early: true }),
        ]);
        expect(title[0].from).toBe(FLOOR);
        expect(other).toEqual([]);
    });

    it("宁可压着线，也不等放大", () => {
        // 右侧有一条线，左侧有一个点
        const [title] = planned(
            [label(0, 0, { early: true })],
            [dot(0.3, 0, { r: 1, soft: true }), dot(-0.7, 0, { r: 20 })],
        );
        expect(title[0]).toMatchObject({ spot: 0, from: FLOOR });
    });

    it("两侧都有点挡着时等放大，不盖住任何一个，也不先占位置", () => {
        const dots = [dot(0.3, 0), dot(-0.3, 0)];
        const [title, other] = planned(
            [
                label(0, 0, { early: true }),
                // 只写得下在它右边稍远的地方，此刻没有东西挡着
                label(0.5, 0.05, { forms: only }),
            ],
            dots,
        );
        expect(title[0].from).toBeGreaterThan(FLOOR);
        expect(other[0].from).toBe(FLOOR);
    });
});

describe("岛名与点", () => {
    /** 占着左右各 30、上下各 8 像素 */
    const name = label(0, 0, {
        forms: [{ ...line(60), spots: [[-30, -8]] }],
        must: true,
        yields: true,
        apart: [AIR, AIR],
    });

    it("它盖住的和挨着的点都不画，放大到离开以后再出现", () => {
        const dots = [
            dot(0.2, 0, { own: 0 }),
            // 点边离字 6 像素
            dot(0.41, 0, { own: 1 }),
            // 离字 10 像素
            dot(0.45, 0, { own: 2 }),
        ];
        const labels = [name, label(5, 5)];
        const hidden = veil(labels, planned(labels, dots), dots);
        expect(hidden.map(({ paper }) => paper)).toEqual([0, 1]);
        expect(hidden[0].from).toBe(FLOOR);
        // 到隔开 7 像素为止：30 + 7 + 5 像素对应 0.2 个单位
        expect(hidden[0].to).toBeCloseTo(42 / 0.2);
    });

    it("被它盖住的那篇，自己的名字也等露出来再写", () => {
        const dots = [dot(0.2, 0, { own: 1 })];
        const labels = [
            name,
            // 名字在下方，本来放得下
            label(0.2, 0, {
                own: 1,
                forms: [{ ...line(30), spots: [[-15, 24]] }],
            }),
        ];
        const slots = planned(labels, dots);
        const [{ to }] = veil(labels, slots, dots);
        expect(slots[1][0].from).toBeGreaterThanOrEqual(to);
        expect(slots[1][0].from).toBeLessThan(to * 1.05);
    });
});

it("字与字隔多远按要得多的那块算，不论它先放还是后放", () => {
    const wide = { apart: [16, 4] } as const;
    const forms = [rightward(60)];
    const second = (x: number, one: Partial<Label>, two: Partial<Label>) =>
        planned([
            label(0, 0, { forms, ...one }),
            label(x, 0, { forms, ...two }),
        ])[1][0].from;
    // 前一块写到 66 像素处，后一块从锚点右边 6 像素处写起
    expect(second(0.65, {}, {})).toBe(FLOOR);
    for (const [one, two] of [
        [wide, {}],
        [{}, wide],
    ]) {
        expect(second(0.65, one, two)).toBeGreaterThan(FLOOR);
        expect(second(0.77, one, two)).toBe(FLOOR);
    }
});

it("两处都放得下时，写在不勉强的那一处", () => {
    const [w, h] = [60, 16];
    const [slots] = planned([
        label(0, 0, {
            forms: [
                {
                    w,
                    h,
                    spots: [
                        [6, -8, 0.4],
                        [-66, -8, 0.1],
                    ],
                    from: 0,
                },
            ],
        }),
    ]);
    expect(slots[0].spot).toBe(1);
});

describe("边界", () => {
    it("靠右边的翻到左侧，不伸出画面", () => {
        const [slots] = planned([label(0.9, 0)], [], {
            frame: [-1, -1, 1, 1],
        });
        expect(slots[0]).toMatchObject({ spot: 1, from: FLOOR });
    });

    it("只写在自己的范围里；整个范围都挤时等放大", () => {
        const [slots] = planned([label(0, 0, { within: [-0.4, -1, 0.4, 1] })]);
        // 右侧要 66 像素，只有 0.4 个单位可用
        expect(slots[0].from).toBeCloseTo(66 / 0.4);
    });
});

describe("非写不可的与让位的", () => {
    const only: Form[] = [{ ...line(60), spots: [[-30, -8]] }];

    it("非写不可的压住别人也写", () => {
        const [, second] = planned([
            label(0, 0, { forms: only }),
            label(0, 0, { forms: only, must: true }),
        ]);
        expect(second[0].from).toBe(FLOOR);
    });

    /** 先写得很短，放大到 800 才展开 */
    const sign = {
        forms: [rightward(10), { ...rightward(200), from: 800 }],
        must: true,
    };
    it("往后要展开的那一处，别的字事先让开", () => {
        // 写在右侧眼下没有东西挡着，展开以后会被压住
        const beside: Form = {
            ...line(60),
            spots: [...rightward(60).spots, [-30, -30]],
        };
        const [, title] = planned([
            label(0, 0, sign),
            label(0.2, 0, { forms: [beside] }),
        ]);
        expect(title).toEqual([
            { form: 0, spot: 1, from: FLOOR, to: Infinity },
        ]);
    });

    it("展开会压住别人时先不展开", () => {
        const [first, second] = planned([
            label(0, 0, sign),
            label(0.1, 0, sign),
        ]);
        expect(second[1].from).toBe(800);
        expect(first[1].from).toBeCloseTo((200 + 4) / 0.1);
        expect(first[0].to).toBe(first[1].from);
    });

    it("岛名排在最前也最后放，别的字让得开就不碰它", () => {
        const [name, title] = planned([
            label(0, 0, { forms: only, yields: true }),
            label(-0.5, 0),
        ]);
        expect(at(name, FLOOR)).toBeDefined();
        expect(title[0].spot).toBe(1);
    });

    it("岛名放大到要和别的字撞上时退场，而不是推迟出现", () => {
        // 题目在岛名左下方，放大时向岛名靠近，进入它的范围
        const wide: Form[] = [{ w: 300, h: 60, spots: [[-150, -30]], from: 0 }];
        const title: Form[] = [{ ...line(60), spots: [[160, -8]] }];
        const [, name] = planned([
            label(-0.05, 0, { forms: title }),
            label(0, 0, { forms: wide, yields: true }),
        ]);
        expect(name[0].from).toBe(FLOOR);
        expect(name[0].to).toBeLessThan(CEILING);
    });
});

it("任何比例下，写出来的字互不重叠", () => {
    let seed = 5;
    const random = () => {
        seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9;
        return ((seed ^ (seed >>> 13)) >>> 0) / 2 ** 32;
    };
    // 排成格子再推歪一点，疏密不匀又不会两篇叠在一处
    const labels = Array.from({ length: 169 }, (_, own) =>
        label(
            ((own % 13) + random() * 0.8) / 6 - 1,
            (Math.floor(own / 13) + random() * 0.8) / 6 - 1,
            {
                own,
                forms: [
                    line(30 + random() * 50),
                    line(90 + random() * 90, 300),
                ],
            },
        ),
    );
    const dots = labels.map(({ x, y, own }) => dot(x, y, { own }));
    const slots = planned(labels, dots);
    let written = 0;
    for (const scale of [100, 140, 230, 420, 900, 1800, 3600]) {
        const shown = labels.flatMap((one, i) => {
            const slot = at(slots[i], scale);
            return slot ? [{ i, box: rectOf(one, slot, scale) }] : [];
        });
        // 只会越来越多，不会放大以后反而少了
        expect(shown.length).toBeGreaterThanOrEqual(written);
        written = shown.length;
        for (const { i, box } of shown) {
            const [x, y, w, h] = box;
            for (const other of shown) {
                if (other.i <= i) continue;
                const [a, b, c, d] = other.box;
                const apart =
                    x + w <= a || a + c <= x || y + h <= b || b + d <= y;
                expect(apart, `${i} 与 ${other.i} 在 ${scale} 重叠`).toBe(true);
            }
            for (const { x: dx, y: dy, own } of dots) {
                if (own === i) continue;
                const [px, py] = [dx * scale, dy * scale];
                const under = px > x && px < x + w && py > y && py < y + h;
                expect(under, `${i} 压着 ${own}`).toBe(false);
            }
        }
    }
    expect(written).toBe(labels.length);
});
