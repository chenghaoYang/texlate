// 数字怎样写：小数位、千分位、单位和好坏方向。
import { describe, expect, it } from "vitest";
import {
    formatterFor,
    grouped,
    linear,
    num,
    readNumber,
    splitValue,
    tickLabels,
    withAxisUnit,
} from "../blocks/numbers";

/** 一组数各写成什么 */
const written = (...values: number[]) => values.map(formatterFor(values));

describe("小数位", () => {
    it("一组数对齐到最多的那一位，最多四位", () => {
        expect(written(1, 2.5, 3.25)).toEqual(["1.00", "2.50", "3.25"]);
        expect(written(0.123456)).toEqual(["0.1235"]);
    });

    it.each([
        ["728 旁边有 2.5", [728, 2.5], ["728", "2.5"]],
        ["100 旁边有 99.8", [100, 99.8, 63.8], ["100", "99.8", "63.8"]],
        ["12.5 旁边有 2.51", [12.5, 2.51], ["12.5", "2.51"]],
        ["负数也一样", [-728, 2.5], ["−728", "2.5"]],
        ["够得上时照样补齐", [56, 43.1, 37.8], ["56.0", "43.1", "37.8"]],
        ["0 跟着大家写", [0, 0.25, 0.5], ["0.00", "0.25", "0.50"]],
    ])("补齐时不写得比最细的那个还精确：%s", (_, values, texts) => {
        expect(written(...values)).toEqual(texts);
    });

    it("很小的数写到第三位有效数字，不写成另一个数", () => {
        expect(num(0.00015)).toBe("0.00015");
        expect(num(0.000123456)).toBe("0.000123");
        expect(written(0.00015, 0.00012, 0.00024)).toEqual([
            "0.00015",
            "0.00012",
            "0.00024",
        ]);
        expect(num(0.00003)).toBe("3×10⁻⁵");
    });

    it("相加留下的尾数不算小数位", () => {
        expect(written(0.1 + 0.2, 0.9)).toEqual(["0.3", "0.9"]);
        expect(written(1.1 * 100)).toEqual(["110"]);
    });
});

describe("一排刻度", () => {
    it.each([
        ["一万以下写全", [0, 5000, 10000], ["0", "5,000", "10K"]],
        ["四位有效数字写得准的照样写短", [12340, 12380], ["12.34K", "12.38K"]],
        ["写短了分不清的写全", [1000100, 1000300], ["1,000,100", "1,000,300"]],
        ["数据自己的横坐标取三位", [131072, 1048576], ["131K", "1.05M"]],
        ["对数刻度各写各的", [1, 1000, 1000000], ["1", "1,000", "1M"]],
    ])("%s", (_, ticks, labels) => {
        expect(tickLabels(ticks)).toEqual(labels);
    });

    it("相邻两格从不写成同一个数，写出来的也不走样", () => {
        for (const range of [
            [12340, 12400],
            [128000, 128900],
            [112500, 137500],
            [1000100, 1000900],
            [0.00012, 0.00024],
        ]) {
            const { ticks } = linear(range);
            const read = tickLabels(ticks).map((label) => readNumber(label)!);
            read.forEach((value, i) => expect(value).toBeCloseTo(ticks[i], 6));
        }
    });

    it("等距的小数补到一样多位，不等距的各写各的", () => {
        expect(tickLabels([-1.1, -1.05, -1, -0.95])).toEqual([
            "−1.10",
            "−1.05",
            "−1.00",
            "−0.95",
        ]);
        expect(tickLabels([0.001, 0.01, 0.1, 1])).toEqual([
            "0.001",
            "0.01",
            "0.1",
            "1",
        ]);
        expect(tickLabels([0.5])).toEqual(["0.5"]);
    });
});

describe("千分位", () => {
    it("四位以上的整数分节，小数部分不动", () => {
        expect(grouped("1000")).toBe("1,000");
        expect(grouped("1048576")).toBe("1,048,576");
        expect(grouped("0.12345")).toBe("0.12345");
        expect(grouped("12,000")).toBe("12,000");
    });

    it("年份不分节", () => {
        expect(grouped("2024")).toBe("2024");
        expect(grouped("2024", "年")).toBe("2024");
        expect(grouped("2024", "条")).toBe("2,024");
    });
});

describe("数字和单位分开", () => {
    it.each([
        ["1000", "条", ["1,000", "条"]],
        ["71.2%", "", ["71.2", "%"]],
        ["2.3×", "×", ["2.3", "×"]],
        ["+4.4", "个百分点", ["+4.4", "个百分点"]],
        ["12.4 ± 0.3", "ms", ["12.4 ± 0.3", "ms"]],
        ["持平", "", ["持平", ""]],
    ])("%s 与 %s", (value, unit, parts) => {
        expect(splitValue(value, unit)).toEqual(parts);
    });
});

it("读数时认得千分位、负号和 K、M 这类缩写", () => {
    expect(readNumber("−1,024")).toBe(-1024);
    expect(readNumber("约 7B 参数")).toBe(7e9);
    expect(readNumber("没提到")).toBeUndefined();
});

it("负零不带负号，极小的数写成科学记数", () => {
    expect(num(-0.00001, 2)).toMatch(/10⁻⁵$/);
    expect(num(-0.001, 2)).toBe("0.00");
});

it.each([
    ["总延迟", "ms", "总延迟 (ms)"],
    ["耗时（需实测）", "秒", "耗时（需实测）(秒)"],
    ["帧数", "帧", "帧数"],
    ["每帧词元", "个", "每帧词元"],
    ["奖励", "", "奖励"],
])("坐标轴的名字带上单位，已经写着的不重复：%s + %s", (name, unit, shown) => {
    expect(withAxisUnit(name, unit)).toBe(shown);
});
