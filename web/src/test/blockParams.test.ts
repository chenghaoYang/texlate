// @vitest-environment jsdom
// 可拨动的小模型：滑杆停在哪些取值上，方向键走多远，说明写什么。
import { describe, expect, it } from "vitest";
import type { ExplorerBlock } from "../api/client";
import { explained, nudged, snap, type Input } from "../blocks/params";

const input = (over: Partial<Input>): Input => ({
    id: "p",
    label: "命中率",
    min: 0,
    max: 1,
    step: 1,
    value: 0.5,
    unit: "",
    scale: "linear",
    ...over,
});
const key = (name: string) => new KeyboardEvent("keydown", { key: name });

describe("滑杆停在哪里", () => {
    it("步长合用时就照步长停", () => {
        const frames = input({ min: 8, max: 64, step: 8, value: 32 });
        expect(snap(frames, 30)).toBe(32);
        expect(snap(frames, 99)).toBe(64);
        const layers = input({ min: 1, max: 3, step: 1, value: 2 });
        expect(snap(layers, 2.4)).toBe(2);
    });

    it("没写步长、只够停在两头时，按区间的百分之一停", () => {
        expect(snap(input({}), 0.3)).toBe(0.3);
        expect(snap(input({ value: 1 }), 0.304)).toBe(0.3);
    });

    it("论文的取值落不到步长上时走细一点，数个数的仍停在整数上", () => {
        expect(snap(input({ max: 5, value: 2.5 }), 2.52)).toBe(2.5);
        const frames = input({ min: 1, max: 100, step: 10, value: 32 });
        expect(snap(frames, 32.4)).toBe(32);
    });

    it("跨几个量级的参数每一段都调得动", () => {
        const rate = input({
            min: 1e-5,
            max: 1e-2,
            value: 1e-4,
            scale: "log",
        });
        expect(snap(rate, 1.234e-5)).toBe(1.2e-5);
        expect(nudged(rate, 1e-5, key("ArrowRight"))).toBe(1.1e-5);
        expect(nudged(rate, 1e-5, key("ArrowLeft"))).toBe(1e-5);
    });
});

it("方向键走一格，带着组合键时不动", () => {
    expect(nudged(input({}), 0.5, key("ArrowUp"))).toBe(0.51);
    expect(nudged(input({}), 0.5, key("a"))).toBeUndefined();
    const held = new KeyboardEvent("keydown", {
        key: "ArrowUp",
        metaKey: true,
    });
    expect(nudged(input({}), 0.5, held)).toBeUndefined();
});

it.each([
    ["按公式推算，不是论文实测。只算延迟。", "只算延迟。"],
    ["**按公式推算，不是论文实测**。只算延迟。", "只算延迟。"],
    ["只算延迟。按公式推算，不是论文实测。", "只算延迟。"],
    ["只算延迟，按公式推算。", "只算延迟，按公式推算。"],
    [
        "Computed from the formula, not measured in the paper. Latency only.",
        "Latency only.",
    ],
])("图下固定写着的那句，说明里不再写一遍：%s", (text, shown) => {
    expect(explained({ text } as ExplorerBlock)).toBe(shown);
});
