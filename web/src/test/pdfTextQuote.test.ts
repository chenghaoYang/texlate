// @vitest-environment jsdom
// 在 PDF 一页的文字里找回一句话，算出它盖住哪几行。

import { describe, expect, it } from "vitest";
import type { TextContent } from "pdfjs-dist/types/src/display/api";
import { around, boxesOf, findQuote, readPage } from "../reader/pdf/textQuote";
import { line, type Line } from "./_pdfkit";

const page = (...items: Line[]) =>
    readPage({
        items,
        styles: { body: { fontFamily: "serif" } },
    } as unknown as TextContent);
const quote = (text: string, before = "", after = "") => ({
    text,
    before,
    after,
});
/** 一句话盖住的行，每行左、下、右、上 */
const boxes = (on: ReturnType<typeof page>, text: string) => {
    const [hit] = findQuote(on, quote(text));
    const flat = boxesOf(on, hit.at, text.length).map(Math.round);
    return Array.from({ length: flat.length / 4 }, (_, i) =>
        flat.slice(4 * i, 4 * i + 4),
    );
};

describe("找一句话", () => {
    it("换行、断词、连写的字形都不妨碍", () => {
        const on = page(
            line("we observe the inter-", 700),
            line("nal state of an e\ufb03cient", 688),
            line("model", 676),
        );
        for (const text of [
            "internal state",
            "inter-\nnal state",
            "efficient model",
        ])
            expect(findQuote(on, quote(text)), text).toHaveLength(1);
    });

    it("出现几次的，前后的字说明是哪一处", () => {
        const on = page(
            line("模型在训练集上表现好", 700),
            line("模型在测试集上表现差", 688),
        );
        const agree = findQuote(on, quote("模型", "表现好", "在测试集")).map(
            (hit) => hit.agree,
        );
        expect(agree).toEqual([1, 7]);
    });

    it("页边竖着的 arXiv 编号不算正文", () => {
        const on = page(
            line("arXiv:2607.05390", 300, {
                transform: [0, 10, -10, 0, 20, 300],
            }),
            line("正文", 700),
        );
        expect(on.text).toBe("正文");
    });

    it("记下前后各二十四个字，靠边的有多少记多少", () => {
        const on = page(line("零一二三四五六七八九".repeat(6), 700));
        const { before, after } = around(on, 30, 2);
        expect([before.length, after.length]).toEqual([24, 24]);
        expect(around(on, 1, 2).before).toBe("零");
    });
});

describe("盖住哪几行", () => {
    it("每行一块，首尾停在选中的字上", () => {
        const on = page(line("甲乙丙丁戊", 700), line("己庚辛壬癸", 680));
        expect(boxes(on, "丁戊己庚")).toEqual([
            [102, 698, 122, 709],
            [72, 678, 92, 689],
        ]);
    });

    it("一行里换了字体、带着上标，还是一块", () => {
        const on = page(
            line("能量为 mc", 700),
            line("2", 705, { transform: [6, 0, 0, 6, 117, 705], width: 3 }),
            line("成正比", 700, { transform: [10, 0, 0, 10, 122, 700] }),
        );
        expect(boxes(on, "能量为mc2成正比")).toHaveLength(1);
    });

    it("左右两栏同样高的两行各是一块", () => {
        const on = page(
            line("左栏最后一行", 100),
            line("右栏第一行", 100, { transform: [10, 0, 0, 10, 320, 100] }),
        );
        expect(boxes(on, "一行右栏")).toHaveLength(2);
    });

    it("行距很紧时上下两块也不交叠", () => {
        const on = page(line("上面一行", 700), line("下面一行", 691));
        const [above, below] = boxes(on, "一行下面");
        expect(below[3]).toBeLessThanOrEqual(above[1]);
    });
});
