// @vitest-environment jsdom
// 选中的内容写成纯文字：用真的重排稿，看粘贴出来的是不是人会写的样子。

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DocBlock, DocInline, ReadingDocument } from "../api/client";
import { textIn, textOf } from "../reader/cmd/plainText";
import { layOut } from "../reader/reading/page";

const math = (tex: string): DocInline => ({ type: "math", tex });
const display = (tex: string, number = ""): DocInline => ({
    type: "display",
    env: "equation",
    rows: [{ tex, number }],
});
let blocks = 0;
const para = (seq: number, en: DocInline[], zh: DocInline[] | null): DocBlock =>
    ({ type: "para", id: `p${++blocks}`, text: { seq, en, zh } }) as DocBlock;

let body: HTMLElement;

beforeEach(() => {
    // 只看译文时原文那一半藏着，和样式表里一样
    document.body.innerHTML = `<style>
        .read-pair > [lang="en"], .read-by[data-in="en"] { display: none }
        .both .read-pair > [lang="en"] { display: block }
    </style><div class="read-body"></div>`;
    body = document.querySelector(".read-body")!;
});
afterEach(() => {
    document.body.innerHTML = "";
});

/** 排好一页，原文也写出来 */
async function page(...content: DocBlock[]) {
    const doc = {
        title: null,
        authors: [],
        published: "",
        blocks: content,
        references: [
            {
                key: "wei",
                number: 3,
                name: { en: "Wei et al.", zh: "Wei 等" },
                year: "2022",
                text: ["J. Wei. Chain of thought."],
            },
        ],
        labels: {},
    } as unknown as ReadingDocument;
    const laid = await layOut(
        doc,
        body,
        () => false,
        () => {},
    );
    for (const write of laid!.sheet.originals.values()) write();
    return body;
}

/** 从含有 `from` 的那段文字选到含有 `to` 的那段 */
function select(from: string, to: string): Range {
    const find = (text: string, last: boolean): [Text, number] => {
        const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
            const node = walker.currentNode as Text;
            const at = node.data.indexOf(text);
            if (at >= 0 && !node.parentElement!.closest("annotation"))
                return [node, last ? at + text.length : at];
        }
        throw new Error(`没有找到 ${text}`);
    };
    const range = document.createRange();
    range.setStart(...find(from, false));
    range.setEnd(...find(to, true));
    return range;
}
const everything = (): Range => {
    const range = document.createRange();
    range.selectNodeContents(body);
    return range;
};

describe("选中的内容写成纯文字", () => {
    it("公式只写一次，写成 TeX；段落之间空一行；藏着的原文不带上", async () => {
        await page(
            para(
                1,
                ["Let ", math("x^2"), " be small."],
                ["设 ", math("x^2"), " 很小。"],
            ),
            para(2, ["Next one."], ["下一段。"]),
        );
        expect(textIn(everything())).toBe("设 $x^2$ 很小。\n\n下一段。");
    });

    it("中西文之间看得见的空隙写成空格，引文和脚注号照看到的来", async () => {
        const note = { type: "note", children: ["脚注"] } as DocInline;
        const cite = { type: "cite", keys: ["wei"], style: "paren" };
        await page(
            para(
                1,
                ["x"],
                [
                    "在 ",
                    math("O(1)"),
                    " 时间内用MLE-bench评测",
                    cite as DocInline,
                    "，提高30%的准确率",
                    note,
                    "。",
                ],
            ),
        );
        expect(textIn(select("在", "准确率"))).toBe(
            "在 $O(1)$ 时间内用 MLE-bench 评测 [3]，提高 30% 的准确率",
        );
    });

    it("公式只选到一部分也整个写出来，只碰到边上的不算", async () => {
        await page(
            para(1, ["x"], ["先看", math("a+b"), "，再看", math("c+d"), "。"]),
        );
        const [first, second] = body.querySelectorAll(".katex-html");
        const range = document.createRange();
        range.setStart(first.querySelector(".mord")!.firstChild!, 0);
        range.setEnd(second.querySelector(".mord")!.firstChild!, 0);
        expect(textIn(range)).toBe("$a+b$，再看");
        range.selectNodeContents(first);
        expect(textIn(range)).toBe("$a+b$");
    });

    it("独占一行的公式自成一行，带着论文里的编号，前后两截仍是一段", async () => {
        await page(
            para(
                1,
                ["We have ", display("a=b", "3"), " where a is new."],
                ["于是有", display("a=b", "3"), "其中 a 是新的。"],
            ),
            para(2, ["End."], ["完。"]),
        );
        expect(textIn(everything())).toBe(
            "于是有\n$$a=b \\tag{3}$$\n其中 a 是新的。\n\n完。",
        );
    });

    it("段首的小标题接着写正文，中文的句号后面不空格", async () => {
        const lead = { seq: 1, en: ["Setup."], zh: ["设置。"] };
        const text = { seq: 2, en: ["We run it."], zh: ["我们来跑。"] };
        await page({ type: "para", id: "p", lead, text } as DocBlock);
        const [whole] = body.querySelectorAll(".read-p");
        expect(textOf(whole, "zh")).toBe("设置。我们来跑。");
        expect(textOf(whole, "en")).toBe("Setup. We run it.");
    });

    it("标题带着编号，列表每项一行，各带自己的记号", async () => {
        await page(
            {
                type: "heading",
                id: "h",
                level: 1,
                number: "2",
                appendix: false,
                text: { seq: 1, en: ["Method"], zh: ["方法"] },
            } as DocBlock,
            {
                type: "list",
                id: "l",
                style: "bullet",
                items: [
                    { blocks: [para(2, ["One."], ["第一。"])] },
                    { blocks: [para(3, ["Two."], ["第二。"])] },
                ],
            } as unknown as DocBlock,
            para(4, ["End."], ["完。"]),
        );
        expect(textIn(everything())).toBe(
            "2 方法\n\n• 第一。\n• 第二。\n\n完。",
        );
        // 从第一项的文字选起，它的记号不在选区里；结尾只碰到下一项的记号时也不写
        expect(textIn(select("第一", "第二。"))).toBe("第一。\n• 第二。");
    });

    it("表格一行一行，格子之间是制表符；空格子和合并的格子都占着位置", async () => {
        const cell = (text: string, more = {}) => ({ en: [text], ...more });
        await page({
            type: "table",
            id: "t",
            head: 1,
            align: ["l", "c", "r"],
            rows: [
                { cells: [cell("Model"), cell("Set"), cell("Score")] },
                { cells: [cell("Ours", { rows: 2 }), cell("A"), cell("1")] },
                { cells: [{}, cell("2")] },
            ],
        } as unknown as DocBlock);
        expect(textIn(everything())).toBe(
            "Model\tSet\tScore\nOurs\tA\t1\n\t\t2",
        );
        expect(textIn(select("A", "2"))).toBe("A\t1\n\t2");
    });

    it("算法带着行号和缩进，代码的换行原样保留", async () => {
        await page(
            {
                type: "algorithm",
                id: "a",
                lines: [
                    { depth: 0, en: ["for all x"], number: 1 },
                    { depth: 1, en: ["visit x"], number: 2, note: ["once"] },
                ],
            } as unknown as DocBlock,
            {
                type: "code",
                id: "c",
                code: "def f():\n    return 1\n",
            } as DocBlock,
        );
        expect(textIn(everything())).toBe(
            "1 for all x\n2   visit x once\n\ndef f():\n    return 1",
        );
    });

    it("对照着看时两种语言都写，一对挨着，段与段之间空一行", async () => {
        await page(
            para(1, ["Trees grow."], ["树会长。"]),
            para(2, ["Rain falls."], ["雨会下。"]),
        );
        body.classList.add("both");
        expect(textIn(everything())).toBe(
            "树会长。\nTrees grow.\n\n雨会下。\nRain falls.",
        );
    });

    it("收起来的参考文献不会混进来", async () => {
        await page(para(1, ["Done."], ["完。"]), {
            type: "references",
            id: "r",
        } as DocBlock);
        expect(textIn(everything())).toBe("完。\n\n参考文献");
        body.querySelector("details")!.open = true;
        expect(textIn(everything())).toBe(
            "完。\n\n参考文献\n\n[3] J. Wei. Chain of thought.",
        );
    });

    it("指明语言时只取那一种，藏着的原文也取得到", async () => {
        await page(
            para(
                1,
                ["Let ", math("x"), " grow."],
                ["让 ", math("x"), " 变大。"],
            ),
            para(2, ["GPT-4"], ["GPT-4"]),
            para(3, ["Not translated."], null),
        );
        const [both, same, alone] = body.querySelectorAll(".read-p");
        expect(textOf(both, "en")).toBe("Let $x$ grow.");
        expect(textOf(both, "zh")).toBe("让 $x$ 变大。");
        expect(textOf(same, "en")).toBe("GPT-4");
        expect(textOf(alone, "en")).toBe("Not translated.");
        expect(textOf(alone, "zh")).toBe("");
    });

    it("没有自己记号的列表补上记号", () => {
        body.innerHTML = `<div><p>先看</p><ol start="2"><li>乙</li><li>丙<ul><li>丁</li></ul></li></ol></div>`;
        expect(textIn(everything())).toBe("先看\n\n2. 乙\n3. 丙\n  • 丁");
    });
});
