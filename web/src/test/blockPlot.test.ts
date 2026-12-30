// 图的公共计算：标签怎样让开，刻度留哪几个，横坐标怎样排开，横条画多长。
import { describe, expect, it } from "vitest";
import type { LinesBlock } from "../api/client";
import { horizontal, thin } from "../blocks/axis";
import { along, barScale, linesIn, placeLabels, spread } from "../blocks/plot";

const evenly = (labels: (string | number)[]) =>
    labels.map((label, i) => ({
        label: String(label),
        at: i / (labels.length - 1),
    }));
const labels = (ticks: { label: string }[]) => ticks.map(({ label }) => label);

describe("线尾的名字", () => {
    it("不挤的留在原处", () => {
        expect(spread([20, 60, 120], [16, 16, 16], 0, 200)).toEqual([
            20, 60, 120,
        ]);
    });

    it("挤在一起的各让一点，先后不变，互不重叠", () => {
        expect(spread([100, 102, 98], [16, 16, 16], 0, 200)).toEqual([
            100, 116, 84,
        ]);
    });

    it("高矮不一时按各自的高度让，整体不出上下边", () => {
        const sizes = [30, 16, 30];
        const out = spread([4, 6, 8], sizes, 0, 200);
        expect(out).toEqual([15, 38, 61]);
        expect(spread([199, 198, 197], sizes, 0, 200).at(0)).toBe(185);
    });
});

describe("名字占几行", () => {
    it("按词折行，一个词比一行还长时照样占满几行", () => {
        expect(linesIn("自回归解码", 100, 12)).toBe(1);
        expect(linesIn("自回归解码的吞吐量", 80, 12)).toBe(2);
        expect(linesIn("supercalifragilistic", 40, 12)).toBe(3);
    });
});

describe("散点旁边的名字", () => {
    const bounds = { left: 0, right: 200, top: 0, bottom: 200 };
    const at = (x: number, y: number) => ({ x, y, r: 5, width: 60 });

    it("右边放得下就写在右边，靠边的换到左边", () => {
        const places = placeLabels([at(50, 50), at(180, 120)], [0, 1], bounds);
        expect(places.map((place) => place?.side)).toEqual(["right", "left"]);
    });

    it("左边有连线时写到上面，靠边的往里错开，不压线也不出界", () => {
        const spots = [at(20, 90), at(190, 60)];
        const [, place] = placeLabels(spots, [1], bounds, along(spots));
        expect(place).toEqual({ side: "top", x: 165, y: 49 });
    });

    it("四面都是连线时，只有一定要写的才压着线写", () => {
        const spots = [at(100, 100)];
        const lines = along([
            { x: 0, y: 80 },
            { x: 200, y: 80 },
            { x: 200, y: 100 },
            { x: 0, y: 100 },
            { x: 0, y: 120 },
            { x: 200, y: 120 },
        ]);
        const write = (must: boolean) =>
            placeLabels(spots, [0], bounds, lines, () => must)[0]?.side;
        expect([write(true), write(false)]).toEqual(["right", undefined]);
    });
});

describe("放不下的刻度", () => {
    it("都放得下时全留着", () => {
        expect(labels(thin(evenly([1, 2, 3, 4]), 300))).toEqual([
            "1",
            "2",
            "3",
            "4",
        ]);
    });

    it("等距的隔几个留一个", () => {
        const years = [2016, 2017, 2018, 2019, 2020, 2021, 2022];
        expect(labels(thin(evenly(years), 200))).toEqual([
            "2016",
            "2018",
            "2020",
            "2022",
        ]);
    });

    it("越来越疏的先留两头，挤在开头的去掉几个", () => {
        const powers = [1, 2, 4, 8, 16, 32, 64];
        const ticks = powers.map((n) => ({
            label: String(n),
            at: (n - 1) / 63,
        }));
        expect(labels(thin(ticks, 260))).toEqual(["1", "8", "16", "32", "64"]);
    });

    it("只放得下一个时留第一个", () => {
        expect(
            labels(thin(evenly(["很长的名字", "也很长的名字"]), 40)),
        ).toEqual(["很长的名字"]);
    });
});

describe("横坐标", () => {
    const block = (
        xs: (string | number)[],
        scale: LinesBlock["x_scale"] = "linear",
    ): LinesBlock => ({
        type: "lines",
        omitted: 0,
        title: "",
        x_label: "",
        y_label: "",
        x_scale: scale,
        series: [
            {
                name: "",
                highlight: false,
                points: xs.map((x) => ({ x, y: 1 })),
            },
        ],
        note: "",
        cite: null,
    });
    const places = (of: LinesBlock) =>
        horizontal(of).stops.map(({ at }) => Number(at.toFixed(2)));

    it("数值按大小排开，对数刻度上翻倍的间隔相等", () => {
        expect(places(block([1, 2, 5]))).toEqual([0, 0.25, 1]);
        expect(places(block([1, 2, 4], "log"))).toEqual([0, 0.5, 1]);
    });

    it("年份不加千分位，其余的数在读数里写全、在刻度上写短", () => {
        const written = (of: LinesBlock) => {
            const { stops, ticks } = horizontal(of);
            return [labels(stops), labels(ticks)];
        };
        expect(written(block([2019, 2024]))).toEqual([
            ["2019", "2024"],
            ["2019", "2024"],
        ]);
        expect(written(block([1000, 12500]))).toEqual([
            ["1,000", "12,500"],
            ["1,000", "12.5K"],
        ]);
    });

    it("日期按真实间隔排开，读不懂的按先后等距", () => {
        expect(places(block(["2020", "2021", "2024"]))).toEqual([0, 0.25, 1]);
        expect(places(block(["小", "中", "大"]))).toEqual([0, 0.5, 1]);
    });

    /** 几条线各有几档，合起来从左到右怎样排 */
    const order = (...lines: string[][]) =>
        horizontal({
            ...block([]),
            x_scale: "category",
            series: lines.flatMap((xs) => block(xs).series),
        }).stops.map(({ key }) => key);

    it.each([
        [
            "缺的一档插回中间",
            [
                ["8K", "32K"],
                ["8K", "16K", "32K"],
            ],
        ],
        [
            "谁也没写全时按大小插",
            [
                ["8K", "32K", "64K"],
                ["8K", "16K", "64K"],
            ],
        ],
        [
            "本来就从大往小排的不倒过来",
            [
                ["64K", "32K", "8K"],
                ["64K", "16K"],
            ],
        ],
        [
            "不是数的只看各条线的先后",
            [
                ["小", "大"],
                ["小", "中", "大"],
            ],
        ],
    ])("几条线的档位不一样时，%s", (_, lines) => {
        const all = order(...lines);
        for (const line of lines)
            expect(all.filter((key) => line.includes(key))).toEqual(line);
        const sizes = all.map(parseFloat).filter(Number.isFinite);
        const falling = sizes.at(0)! > sizes.at(-1)!;
        expect(sizes).toEqual(
            sizes.toSorted((a, b) => (falling ? b - a : a - b)),
        );
        expect(new Set(all).size).toBe(all.length);
    });

    it("几条线的先后互相矛盾时每一档仍只出现一次", () => {
        expect(order(["甲", "乙"], ["乙", "甲"])).toEqual(["甲", "乙"]);
    });
});

describe("横条画多长", () => {
    it("每根只给自己末尾的字留地方", () => {
        const bars = [
            { size: 1, room: 40 },
            { size: 0.5, room: 90 },
            { size: 0.4, room: 60 },
        ];
        const { unit, zero, reach } = barScale(bars);
        expect([unit, zero]).toEqual([
            "min((100% - 40px) / 1, (100% - 90px) / 0.5)",
            "0px",
        ]);
        expect([reach(400), reach(120)]).toEqual([360, 60]);
    });

    it("有正有负时两边各留各的，零点让到最长的负条写得下", () => {
        const bars = [
            { size: -0.6, room: 50 },
            { size: 0.4, room: 70 },
        ];
        const { unit, zero, reach } = barScale(bars);
        expect([unit, zero]).toEqual([
            "calc((100% - 120px) / 1)",
            "calc(var(--unit) * 0.6 + 50px)",
        ]);
        expect(reach(400)).toBe(280);
    });

    it("全是零也算得出长度", () => {
        expect(barScale([{ size: 0, room: 30 }]).unit).toBe(
            "calc((100% - 30px) / 1)",
        );
    });
});
