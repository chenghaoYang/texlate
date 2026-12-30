// 星图的数据：接口给的论文、星群与关系怎样整理成岛、名字和路径。
import { describe, expect, it } from "vitest";
import { headOf, otherEnd, route } from "../explore/atlas/chart";
import { tieBrief } from "../explore/atlas/scene";
import { s } from "../explore/atlas/strings";
import { atlasOf, chartOf, sketch, surveyOf } from "./_atlas";

describe("读进来的论文", () => {
    it("年月以发表日期为准，没有日期时用小数年份，都没有就空着", () => {
        const { papers } = chartOf({
            papers: {
                有日期: { year: 2020, card: { published: "2024-03-15" } },
                // 接口只留两位小数：2024.17 是三月
                只有年份: { year: 2024.17 },
                都没有: { year: null },
            },
        });
        const march = 2024 * 12 + 2;
        expect(papers.map(({ month }) => month)).toEqual([
            march,
            march,
            undefined,
        ]);
    });

    it("题目里没有写到大家叫惯的名字时，写全时名字在前、题目在后", () => {
        const { papers } = chartOf({
            papers: {
                "DeepSeek-R1：用强化学习激励推理能力": {
                    card: { nick: "DeepSeek-R1" },
                },
                从自然语言监督中学习视觉模型: { card: { nick: "CLIP" } },
                让我们逐步验证: {},
            },
        });
        expect(papers.map(headOf)).toEqual([
            ["DeepSeek-R1：用强化学习激励推理能力", ""],
            ["CLIP", "从自然语言监督中学习视觉模型"],
            ["让我们逐步验证", ""],
        ]);
    });

    it("缺了名片或星群的不画，没有论文的星群不占岛", () => {
        const atlas = sketch({
            papers: { 甲一: {}, 没名片: {}, 没星群: { cluster: "乙" } },
            clusters: { 空着: {} },
        });
        delete atlas.papers["没名片"];
        atlas.clusters = atlas.clusters.filter(({ id }) => id !== "乙");
        const { chart } = surveyOf(atlas);
        expect(chart.papers.map(({ title }) => title)).toEqual(["甲一"]);
        expect(chart.isles.map(({ id }) => id)).toEqual(["甲"]);
    });

    it("库外的论文收入以后换了键，用原来的 arXiv 键照样找得到", () => {
        const chart = chartOf({
            papers: { "task:t1": { card: { arxiv_id: "2401.00001" } } },
        });
        expect(chart.paper("arxiv:2401.00001")).toBe(chart.papers[0]);
        expect(chart.paper("task:t1")).toBe(chart.papers[0]);
    });

    it("被引越多点越大", () => {
        const { papers } = chartOf({
            papers: { 零: { size: 0 }, 一: { size: 1 }, 四: { size: 4 } },
        });
        const [zero, one, four] = papers.map(({ r }) => r);
        expect(zero).toBeLessThan(one);
        expect(one).toBeLessThan(four);
    });

    it("自己的论文没人引用，点也比没收进来的大得多", () => {
        const { papers } = chartOf({
            papers: {
                自己的: { size: 0 },
                常被引用的: { kind: "cited", size: 40 },
                新的: { kind: "candidate", size: 40 },
            },
        });
        const [mine, ...others] = papers.map(({ r }) => r);
        for (const r of others) expect(mine).toBeGreaterThan(r * 1.3);
    });
});

describe("岛名", () => {
    it("拆成几座的方向只写自己的主题；主题重名时，单独提到要连方向一起说", () => {
        const { isles } = chartOf({
            papers: {
                a: { cluster: "rl.0" },
                b: { cluster: "rl.1" },
                c: { cluster: "vlm.0" },
            },
            clusters: {
                "rl.0": { name: "强化学习 · 蒸馏" },
                "rl.1": { name: "强化学习 · 对齐" },
                "vlm.0": { name: "多模态 · 对齐" },
            },
        });
        expect(isles.map(({ label }) => label)).toEqual([
            "蒸馏",
            "对齐",
            "对齐",
        ]);
        expect(isles.map(({ call }) => call)).toEqual([
            "蒸馏",
            "强化学习 · 对齐",
            "多模态 · 对齐",
        ]);
    });
});

describe("两篇之间最短的一串关系", () => {
    const chart = chartOf({
        papers: { 甲: {}, 乙: {}, 丙: {}, 丁: {}, 孤: {} },
        edges: [
            { source: "甲", target: "乙", weight: 0.9 },
            { source: "乙", target: "丁", weight: 0.9 },
            { source: "甲", target: "丙", weight: 0.2 },
            { source: "丙", target: "丁", weight: 0.2 },
        ],
    });
    const walk = (from: string, to: string) => {
        let at = chart.paper(from)!;
        return route(chart, at, chart.paper(to)!)?.map((tie) => {
            at = otherEnd(tie, at);
            return at.title;
        });
    };

    it("一样长时走关系更强的那条，从头到尾首尾相接", () => {
        expect(walk("甲", "丁")).toEqual(["乙", "丁"]);
        expect(walk("丁", "甲")).toEqual(["乙", "甲"]);
    });

    it("连不上时没有", () => {
        expect(walk("甲", "孤")).toBeUndefined();
    });
});

it("地图上的关系说明只写第一句，不带句号；太长的只说是哪种关系", () => {
    const brief = (note: string) => {
        const { papers, ties } = chartOf({
            papers: { 甲: {}, 乙: {} },
            edges: [{ source: "甲", target: "乙", kind: "cites", note }],
        });
        return tieBrief(ties[0][0], papers[1]);
    };
    expect(brief("沿用了它的损失函数。只换了数据。")).toBe(
        "沿用了它的损失函数",
    );
    expect(brief("Builds on GPT-4.5.")).toBe("Builds on GPT-4.5");
    expect(brief("在讨论注意力的计算开销时用一整段话引用了它")).toBe(s.toIt);
});

describe.each([57, 300, 1500])("%i 篇时的颜色", (count) => {
    const { chart, home } = surveyOf(count);
    const fieldOf = (id: string) => id.replace(/\.\d+$/, "");

    it("同一个方向拆出来的几座岛同色", () => {
        const hues = new Map<string, Set<number>>();
        for (const { id, hue } of chart.isles)
            hues.set(
                fieldOf(id),
                (hues.get(fieldOf(id)) ?? new Set()).add(hue),
            );
        for (const set of hues.values()) expect(set.size).toBe(1);
    });

    it("挨着的两个方向不同色", () => {
        const { x, y, reach } = home;
        for (const a of chart.isles)
            for (const b of chart.isles) {
                if (a.index >= b.index || fieldOf(a.id) === fieldOf(b.id))
                    continue;
                const near = Math.min(
                    ...a.papers.flatMap(({ index: i }) =>
                        b.papers.map(({ index: j }) =>
                            Math.hypot(x[i] - x[j], y[i] - y[j]),
                        ),
                    ),
                );
                if (near < reach * 2)
                    expect(a.hue, `${a.name} 与 ${b.name}`).not.toBe(b.hue);
            }
    });
});

it("用户自己的分组保留它的颜色，自动归出来的让开", () => {
    const dots = (cluster: string, x: number) =>
        Object.fromEntries(
            Array.from({ length: 6 }, (_, i) => [
                `${cluster}${i}`,
                { cluster, x: x + (i % 3) * 0.3, y: Math.floor(i / 3) * 0.3 },
            ]),
        );
    const { chart } = surveyOf(
        sketch({
            // 自动归出来的更大，也还是它让
            papers: {
                ...dots("auto-1", 0),
                ...dots("我的", 1),
                多: { cluster: "auto-1", x: 0.4, y: 0.6 },
            },
            clusters: { "auto-1": { hue: 145 }, 我的: { hue: 165 } },
        }),
    );
    const hue = (id: string) => chart.isle(id)!.hue;
    expect(hue("我的")).toBe(165);
    expect(Math.abs(hue("auto-1") - 165)).toBeGreaterThanOrEqual(30);
});

it("样例里每篇论文都有自己的岛，每条关系两头都在图上", () => {
    const atlas = atlasOf(300);
    const { chart } = surveyOf(atlas);
    expect(chart.papers).toHaveLength(300);
    for (const { index, isle } of chart.papers)
        expect(chart.isles[isle].papers).toContain(chart.papers[index]);
    const count = chart.ties.reduce((sum, list) => sum + list.length, 0);
    expect(count).toBe(atlas.edges.length * 2);
});
