// 说到的数在引文里写没写着。认法须和服务端核对时一样，见 tests/server/test_explore_backing.py。
import { describe, expect, it } from "vitest";
import { claimed, lacking, spotted } from "../blocks/numerals";

const lost = (says: string, quote: string) =>
    lacking(claimed(says), [quote]).map(({ text }) => text);

it.each([
    ["高 3.05%", ["3.05%"]],
    ["从 1,536 个减到 85.0 个", ["1,536", "85.0"]],
    ["快 7.9 分，省 35%", []],
    ["2026 年训了 1000 步", []],
    ["EAGLE-3.12 和 Qwen2.55", []],
])("只有写得精确的数才算实测值：%s", (says, measured) => {
    const precise = claimed(says).filter((each) => each.measured);
    expect(precise.map(({ text }) => text)).toEqual(measured);
});

it.each([
    ["千分位", "1536 个", "retains 1,536 tokens"],
    ["百分数和小数", "62.7%", "an accuracy of 0.627"],
    ["量级", "80 亿参数", "an 8B model"],
    ["英文单词", "3 倍", "three times faster"],
])("写法不同也认得是同一个数：%s", (_, says, quote) => {
    expect(lost(says, quote)).toEqual([]);
});

it("只列出引文没写着的，名字里的数不算", () => {
    expect(lost("Qwen3 从 304M 减到 87M", "Student 87M 65.7")).toEqual([
        "304M",
    ]);
});

describe("在引文里标出说到的数", () => {
    const marked = (quote: string, says: string) =>
        spotted(quote, claimed(says))
            .map(({ text, said }) => (said ? `[${text}]` : text))
            .join("");

    it("一行全是数时，只标说到的那几个", () => {
        expect(
            marked("Qwen3 / 8B 62.58 62.64 62.75 34.7%", "62.64%，省 34.7%"),
        ).toBe("Qwen3 / 8B 62.58 [62.64] 62.75 [34.7%]");
    });

    it("没说到数时照原样写", () => {
        expect(marked("It is faster.", "更快")).toBe("It is faster.");
    });
});
