// @vitest-environment jsdom
// 时间刻度：读到哪个月份，都知道是哪一年的。
import { describe, expect, it, vi } from "vitest";
import { marksOf, type Tick } from "../explore/atlas/ticks";
import { timeScale } from "../explore/atlas/timeline";
import { surveyOf } from "./_atlas";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

const yearOf = (month: number) => Math.floor(month / 12);
/** 从 first 年一月起，每年各有多宽，像素；一年里十二个月一样宽 */
const yearsOf = (first: number, widths: number[]): Tick[] => {
    let x = 0;
    return widths.flatMap((width, i) =>
        Array.from({ length: 12 }, (_, m) => {
            const at = { month: (first + i) * 12 + m, x };
            x += width / 12;
            return at;
        }),
    );
};
const texts = (ticks: Tick[]) =>
    marksOf(ticks, ticks.at(-1)!.x + 40).map(({ text }) => text);

it("两个年份隔着 40 像素就都写，后面的月份不会算到前一年头上", () => {
    // 2021 年只有 55 像素宽，2022 年宽得多
    expect(texts(yearsOf(2021, [55, 130, 50, 130]))).toEqual([
        "2021",
        "2022",
        "7 月",
        "2023",
        "2024",
        "7 月",
    ]);
});

it("挤着的几年里，论文多、地方宽的那年一定写", () => {
    expect(texts(yearsOf(2019, [14, 14, 14, 30, 260]))).toEqual([
        "2019",
        "2023",
        "4 月",
        "7 月",
        "10 月",
    ]);
});

describe.each([5, 18, 57, 300, 1500])("%i 篇", (count) => {
    const months = surveyOf(count).chart.papers.flatMap(
        ({ month }) => month ?? [],
    );
    /** 各种宽度、放大到各种程度、推到各处时，看得见的月初和写出来的刻度 */
    const views = [160, 360, 800, 1300].flatMap((width) =>
        [1, 1.6, 2.6, 6, 16, 40].flatMap((zoom) =>
            [0, 0.3, 0.62, 0.9].map((from) => {
                const { first, last, x } = timeScale(months, 0, width * zoom);
                const ticks = Array.from({ length: last - first }, (_, i) => ({
                    month: first + i,
                    x: x(first + i) - from * width * zoom,
                })).filter(({ x }) => x >= 0 && x < width - 24);
                return { width, ticks, marks: marksOf(ticks, width) };
            }),
        ),
    );

    it("轴上每个月份，往左数最近的年份就是它自己的", () => {
        for (const { marks } of views) {
            let said = NaN;
            for (const { month, text } of marks) {
                said = Number(/\d{4}/.exec(text)?.[0] ?? said);
                expect(said, marks.map(({ text }) => text).join(" ")).toBe(
                    yearOf(month),
                );
            }
        }
    });

    it("相邻两年隔得开就都写，字不叠着字", () => {
        for (const { width, ticks, marks } of views) {
            const written = new Set(marks.map(({ month }) => month));
            const years = ticks.filter(({ month }) => month % 12 === 0);
            years.forEach(({ month, x }, i) => {
                if ((years[i + 1]?.x ?? width) - x >= 40)
                    expect(written).toContain(month);
            });
            marks.slice(1).forEach(({ x }, i) => {
                // 一个汉字或两个数字约 12 像素
                const { text } = marks[i];
                const wide = text.replace(/[\d ]{2}/g, "口").length * 12;
                expect(x - marks[i].x, text).toBeGreaterThan(wide);
            });
        }
    });
});
