// @vitest-environment jsdom
// 标签的断行。测试环境没有画布，字宽按汉字一格、字母 0.55 格估。
import { describe, expect, it, vi } from "vitest";
import { breakLines } from "../explore/atlas/text";

vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
const FONT = "10px sans-serif";

describe("断行", () => {
    it("放得下就写成一行", () => {
        expect(breakLines("高效推理", FONT, 40, 2)).toEqual({
            lines: ["高效推理"],
            width: 40,
        });
    });

    it("要折行时各行长短相近，不会只剩一个词在末行", () => {
        const { lines } = breakLines("推理与测试时的算力分配", FONT, 90, 2);
        expect(lines).toHaveLength(2);
        const [first, last] = lines.map(({ length }) => length);
        expect(Math.abs(first - last)).toBeLessThanOrEqual(3);
    });

    it("放不下时在词的边界截断，以省略号收尾", () => {
        const { lines, width } = breakLines(
            "Scaling test-time compute optimally",
            FONT,
            90,
            1,
        );
        expect(lines).toEqual(["Scaling…"]);
        expect(width).toBeLessThanOrEqual(90);
    });

    it("断在间隔号处时，行首和行尾都不留下它", () => {
        const note = "自动科研 · 22 papers";
        expect(breakLines(note, FONT, 200, 2).lines).toEqual([note]);
        for (const room of [50, 60, 70])
            for (const line of breakLines(note, FONT, room, 3).lines)
                expect(line).not.toMatch(/^·|·$/);
    });
});
