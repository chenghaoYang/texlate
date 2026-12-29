// @vitest-environment jsdom
// 复制全文：内容块写成 Markdown，数字和句子仍带着出处。
import { describe, expect, it, vi } from "vitest";
import type { AskTurn, BarsBlock, Block, Cite } from "../api/client";
import { markdownOf } from "../blocks/markdown";
import { transcript } from "../explore/ask/transcript";
import { card } from "./_papers";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

const cite = (paper: string, page: number | null, found = true): Cite => ({
    paper,
    page,
    quote: "",
    found,
    numbers: false,
});
const papers = {
    a: card("a", {
        title: "Group Policy",
        title_zh: "分组策略",
        short_zh: "GRPO",
        arxiv_id: "2402.03300",
    }),
    b: card("b", { short_zh: "PPO" }),
};
const write = (...blocks: Block[]) => markdownOf(blocks, { papers });
const prose = (text: string, ...cites: Cite[]): Block => ({
    type: "prose",
    text,
    cites,
});
const bars = (...cites: (Cite | null)[]): BarsBlock => ({
    type: "bars",
    title: "甲更快",
    unit: "ms",
    better: "lower",
    note: "同一张卡",
    items: cites.map((from, i) => ({
        label: ["甲", "乙", "丙"][i],
        value: i + 1,
        group: "",
        highlight: false,
        cite: from,
    })),
});

describe("正文", () => {
    it("角标换成哪篇、第几页；刚说过的那篇只写页码", () => {
        expect(
            write(
                prose(
                    "**更省**：少一个模型[1]，也更稳[2]。另一种要多训一个[3]。",
                    cite("a", 3),
                    cite("a", 5),
                    cite("b", null),
                ),
            ),
        ).toBe(
            "**更省**：少一个模型（GRPO p.3），也更稳（p.5）。另一种要多训一个（PPO 摘要）。",
        );
    });

    it("代码和公式里的方括号不动，缩进的子项照样换掉", () => {
        expect(
            write(
                prose(
                    "取 `x[1]` 和 $a[1]$：\n- 先\n  - 后[1]\n  - 再[2]",
                    cite("a", 3),
                    cite("a", 4),
                ),
            ),
        ).toBe(
            "取 `x[1]` 和 $a[1]$：\n- 先\n  - 后（GRPO p.3）\n  - 再（p.4）",
        );
    });

    it("没对上原文的角标不冒充出处，也不留下编号", () => {
        expect(write(prose("这句没找到[1]。", cite("a", 3, false)))).toBe(
            "这句没找到。",
        );
    });
});

describe("图写成它背后的数据", () => {
    it("各行出处不同时另起一列，没对上原文的照实写", () => {
        expect(write(bars(cite("a", 3), cite("b", 9), null))).toBe(
            [
                "### 甲更快",
                "",
                "| 名称 | ms | 出处 |",
                "| --- | --- | --- |",
                "| 甲 | 1 | GRPO p.3 |",
                "| 乙 | 2 | PPO p.9 |",
                "| 丙 | 3 | 没在原文找到这句话 |",
                "",
                "越低越好；同一张卡",
            ].join("\n"),
        );
    });

    it("都出自同一页时只在表下写一处", () => {
        const text = write(bars(cite("a", 3), cite("a", 3)));
        expect(text).not.toContain("出处");
        expect(text).toContain("越低越好；同一张卡（GRPO p.3）");
    });

    it("格子里的竖线和换行不会拆散表格", () => {
        const text = write({
            type: "table",
            title: "",
            note: "",
            columns: [{ label: "写法", paper: "", align: "left" }],
            rows: [
                {
                    label: "条件概率",
                    highlight: false,
                    cells: [{ text: "p(x|y)\n要归一", mark: "", cite: null }],
                },
            ],
        });
        expect(text.split("\n").at(-1)).toBe("| 条件概率 | p(x\\|y) 要归一 |");
    });
});

it("整段提问：问题作标题，没答完的写明，最后列出引用的论文", () => {
    const turn = (question: string, over: Partial<AskTurn>): AskTurn => ({
        question,
        status: "done",
        steps: [],
        blocks: [],
        followups: [],
        missing: [],
        dropped: 0,
        error: "",
        agent: "claude",
        model: "",
        started_at: 0,
        finished_at: 1,
        ...over,
    });
    expect(
        transcript(
            [
                turn("哪种\n更省？", {
                    blocks: [prose("少一个模型[1]。", cite("a", 3))],
                    dropped: 1,
                }),
                turn("为什么？", {
                    status: "stopped",
                    blocks: [prose("因为[1]", cite("a", 8))],
                }),
            ],
            { papers },
        ),
    ).toBe(
        [
            "# 哪种 更省？",
            "少一个模型（GRPO p.3）。",
            "有 1 处没通过原文核对，已去掉。",
            "## 为什么？",
            "因为（GRPO p.8）",
            "没有答完",
            "## 引用的论文",
            "- [分组策略](https://arxiv.org/abs/2402.03300)：p.3、p.8",
        ].join("\n\n"),
    );
});
