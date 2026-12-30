// @vitest-environment jsdom
// 对照表：哪几格加粗，列宽怎样分，放不下时改成什么样。
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Cite, Said, TableBlock } from "../api/client";
import BlockView from "../blocks/BlockView";
import { figures, gridOf, winners, type Column } from "../blocks/grid";
import { textWidth } from "../blocks/plot";
import { s } from "../blocks/strings";
import { mountToBody } from "./helpers";

type Row = TableBlock["rows"][number];
const row = (label: string, texts: string[], highlight = false): Row => ({
    label,
    highlight,
    cells: texts.map((text) => ({ text, mark: "", cite: null })),
});
const table = (
    columns: string[],
    rows: Row[],
    papers: string[] = [],
): TableBlock => ({
    type: "table",
    omitted: 0,
    title: "",
    note: "",
    columns: columns.map((label, i) => ({
        label,
        paper: papers[i] ?? "",
        align: "left",
    })),
    rows,
});

describe("加粗最好的", () => {
    it("列名说得清好坏时按列比，行名里的「全精度」不算指标", () => {
        const block = table(
            ["准确率 (%)", "延迟 (ms)"],
            [row("全精度", ["78.4", "212"]), row("4 比特", ["77.6", "88"])],
        );
        expect([...winners(block)].sort()).toEqual(["0:0", "1:1"]);
    });

    it("一列一篇论文时按行比", () => {
        const block = table(
            ["甲", "乙"],
            [
                row("准确率", ["55.5%", "71.2%"]),
                row("延迟", ["3.1 s", "2.4 s"]),
            ],
        );
        expect([...winners(block)]).toEqual(["0:1", "1:1"]);
    });

    const bold = (label: string, texts: string[]) =>
        [...winners(table(texts.map(String), [row(label, texts)]))].map(
            (at) => texts[Number(at.split(":")[1])],
        );
    it.each([
        ["显存", ["24 GB", "800 MB"], "800 MB"],
        ["延迟", ["950 ms", "1.2 s"], "950 ms"],
        ["训练时间", ["3.2 h", "45 min", "2 小时"], "45 min"],
        ["参数量", ["1.3B", "700M", "1 亿"], "1 亿"],
        ["准确率", ["0.71", "65.7%"], "0.71"],
        ["准确率", ["92.1", "90.3%"], "92.1"],
        ["准确率", ["71.2 ± 0.4%", "未报告", "", "65.7%"], "71.2 ± 0.4%"],
    ])("单位不同时换算了再比：%s %j", (label, texts, best) => {
        expect(bold(label, texts)).toEqual([best]);
    });

    it.each([
        ["单位换算不了", "成本", ["$3.2", "¥20", "8 GPU 小时"]],
        ["有一格另带条件", "准确率", ["92.1%（5-shot）", "90.3%", "88.0%"]],
        ["有一格不是数", "显存", ["24 GB", "OOM"]],
        ["年份不分好坏", "发表时间", ["2023", "2025"]],
    ])("%s时不加粗", (_, label, texts) => {
        expect(bold(label, texts)).toEqual([]);
    });

    it("都一样或者不知道哪边好时不加粗", () => {
        expect(
            winners(table(["甲", "乙"], [row("准确率", ["70", "70"])])).size,
        ).toBe(0);
        expect(
            winners(table(["甲", "乙"], [row("层数", ["12", "24"])])).size,
        ).toBe(0);
    });
});

const cells = (texts: string[], isNumeric = false): Omit<Column, "name"> => ({
    numeric: isNumeric,
    slot: 0,
    cells: texts.map((text) => ({ text, extra: 0 })),
});
const long =
    "混合题的单条输出是全过题的一倍半到两倍半，跳过全过题省下的份额比题数少。";
const sentences = (count: number): Column[] =>
    Array.from({ length: count }, (_, i) => ({
        name: `论文${i}`,
        ...cells([long, long]),
    }));
const labels = ["要解决的", "做法"];
const total = ({ widths, gap }: { widths: number[]; gap: number }) =>
    widths.reduce((a, b) => a + b, 0) + gap * (widths.length - 1);

describe("列宽", () => {
    it("两三列长句等分剩下的宽度，加起来正好放得下", () => {
        for (const count of [2, 3]) {
            const grid = gridOf(labels, sentences(count), 664);
            const [, ...columns] = grid.widths;
            expect(grid.mode).toBe("fit");
            expect(new Set(columns).size).toBe(1);
            expect(columns[0]).toBeGreaterThanOrEqual(160);
            expect(total(grid)).toBeLessThanOrEqual(664);
            expect(total(grid)).toBeGreaterThan(655);
        }
    });

    it("短的一列只占它要的，长的一列拿走剩下的", () => {
        const { widths } = gridOf(
            labels,
            [
                { name: "代码", ...cells(["有", "没有"]) },
                { name: "发现", ...cells([long + long]) },
            ],
            664,
        );
        expect(widths[1]).toBeLessThan(60);
        expect(widths[2]).toBeGreaterThan(450);
    });

    it("各列都写得下还有富余时，长行名写在一行里；没有富余就折行", () => {
        const name = "半划分去 Stage 3（退回到桥的终点）";
        const numbers = (count: number) =>
            Array.from({ length: count }, (_, i) => ({
                name: `教师${i}`,
                ...cells(["78.5% → 75.4%"], true),
            }));
        expect(gridOf([name], numbers(2), 608).widths[0]).toBeGreaterThan(200);
        const tight = gridOf([name], numbers(3), 590);
        expect(tight.mode).toBe("fit");
        expect(tight.widths[0]).toBeLessThanOrEqual(200);
    });

    describe("数字后面跟着页码标签时", () => {
        const name = "8B AIME24";
        const tagged = {
            name,
            numeric: true,
            slot: 40,
            cells: [{ text: "25.2%", extra: 40 }],
        };

        it("列名和数字对齐，不占标签那一栏", () => {
            const other = { name: "乙", ...cells(["1"], true) };
            const [first] = gridOf([""], [tagged, other], 180).widths;
            expect(first - 40).toBeGreaterThanOrEqual(textWidth(name, 14));
        });

        it("地方不够时先折列名，行名仍写在一行里", () => {
            const label = "半划分去 Stage 3（仅前半桥接）";
            const columns = Array.from({ length: 4 }, () => tagged);
            const [first, second] = gridOf([label], columns, 684).widths;
            expect(first).toBeGreaterThanOrEqual(
                Math.floor(textWidth(label, 14)),
            );
            expect(second - 40).toBeLessThan(textWidth(name, 14));
            expect(second - 40).toBeGreaterThanOrEqual(textWidth("AIME24", 14));
        });
    });

    it("每列分不到 160px 时左右滑动，每列仍然够宽", () => {
        const grid = gridOf(labels, sentences(5), 664);
        expect(grid.mode).toBe("slide");
        expect(total(grid)).toBeGreaterThan(664);
        expect(Math.min(...grid.widths.slice(1))).toBeGreaterThanOrEqual(160);
    });

    it("很窄时长句改成一项一段，全是数字的仍然是一张表", () => {
        expect(gridOf(labels, sentences(2), 340).mode).toBe("cards");
        const numbers = ["准确率 (%)", "延迟 (ms)", "显存 (GB)"].map(
            (name) => ({ name, ...cells(["78.4", "212"], true) }),
        );
        const grid = gridOf(["全精度", "4 比特（本文）"], numbers, 340);
        expect(grid.mode).toBe("fit");
        expect(total(grid)).toBeLessThanOrEqual(340);
    });
});

const drawn = (block: TableBlock, width: number) => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(
        width,
    );
    return mountToBody(() => (
        <BlockView block={block} context={{ papers: {} }} />
    ));
};
const texts = (root: Element, selector: string) =>
    [...root.querySelectorAll(selector)].map((el) => el.textContent);
const compared = table(
    ["LiteFrame", "Image-First"],
    [row("要解决的", [long, long]), row("做法", [long, ""], true)],
    ["a", "b"],
);

describe("放在多宽的地方", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("放得下时是一张不滑动的表，没提到的格子写明没提到", () => {
        const root = drawn(compared, 664);
        expect(root.querySelector("table")?.style.width).toBe("100%");
        expect(root.querySelector(".slides, .bk-table-slide")).toBeNull();
        expect(texts(root, ".bk-absent")).toEqual([s.unknown]);
    });

    it("很窄时一项一段，段里两篇上下排", () => {
        const root = drawn(compared, 340);
        expect(root.querySelector("table")).toBeNull();
        expect(texts(root, ".bk-table-card h4")).toEqual(["要解决的", "做法"]);
        expect(texts(root, ".bk-table-card:first-of-type dt")).toEqual([
            "LiteFrame",
            "Image-First",
        ]);
        expect(root.querySelectorAll(".bk-table-card.lead")).toHaveLength(1);
    });

    it("很窄又有好几篇时改成一篇一段", () => {
        const papers = ["甲", "乙", "丙", "丁"];
        const root = drawn(
            table(
                papers,
                [
                    row(
                        "做法",
                        papers.map(() => long),
                    ),
                ],
                papers,
            ),
            340,
        );
        expect(texts(root, ".bk-table-card h4")).toEqual(papers);
    });

    it("要左右滑动时说明一共几列，滑动的那块用键盘也能到", () => {
        const names = ["甲", "乙", "丙", "丁", "戊"];
        const root = drawn(
            table(names, [
                row(
                    "做法",
                    names.map(() => long),
                ),
            ]),
            664,
        );
        const area = root.querySelector<HTMLElement>(".bk-table-scroll")!;
        expect(area.tabIndex).toBe(0);
        expect(area.getAttribute("aria-label")).toBe(s.slide(5));
        expect(texts(root, ".bk-table-slide")).toEqual([s.slide(5)]);
    });

    it("数值列里没提到的写一道横线，读屏和停留时说明是没提到", () => {
        const root = drawn(
            table(
                ["准确率"],
                [row("甲", ["70"]), row("乙", ["71"]), row("丙", [""])],
            ),
            664,
        );
        const [gap] = root.querySelectorAll<HTMLElement>(".bk-absent");
        expect(gap.textContent).toBe("—");
        expect(gap.title).toBe(s.unknown);
    });

    it("一列多半画着横线时，写了数的几格照样按数字对齐", () => {
        const aligned = (texts: string[]) =>
            drawn(
                table(
                    ["AIME"],
                    texts.map((text, y) => row(`第 ${y} 行`, [text])),
                ),
                664,
            )
                .querySelectorAll("thead th")[0]
                .getAttribute("data-align");
        expect(aligned(["24.6%", "—", "", "未报告"])).toBe("right");
        expect(aligned(["24.6%", "没有做", "另做了"])).toBe("left");
        expect(aligned(["—", ""])).toBe("left");
    });

    it("一格里连着写了几个数，也按数字对齐；日期不算", () => {
        const figure = ["79.3%", "71.5% (-7.8)", "78.5% → 75.4% (-3.1)"];
        expect(figure.every(figures)).toBe(true);
        expect(["2024-05", "第 3 名", "8B 教师", "—"].some(figures)).toBe(
            false,
        );
    });
});

describe("格子里的数和它的出处", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    const cited = (
        text: string,
        over: Partial<Cite>,
    ): Row["cells"][number] => ({
        text,
        mark: "",
        cite: {
            paper: "arxiv:1",
            page: 3,
            quote: "Student 87M 65.7",
            found: true,
            numbers: false,
            said: [],
            ...over,
        },
    });
    const LOST = { found: false, page: null };
    const said = (text: string, why: "" | "page" = ""): Said => ({
        text,
        written: why ? "" : text,
        why,
    });
    /** 每格：标签写什么，有没有画虚框，数字有没有画虚线 */
    const marks = (column: [string, Partial<Cite>][]) => {
        const root = drawn(
            table(
                ["准确率"],
                column.map(([text, over], y) => ({
                    ...row(`第 ${y} 行`, []),
                    cells: [cited(text, over)],
                })),
            ),
            664,
        );
        const cells = [...root.querySelectorAll("tbody td")].map((cell) => {
            const chip = cell.querySelector(".bk-cite");
            return [
                chip?.textContent,
                !!chip?.classList.contains("bk-mismatch"),
                !!cell.querySelector(".bk-missing:not(.bk-cite)"),
            ];
        });
        return { cells, key: texts(root, ".bk-key span") };
    };

    it("数值格：不在引文里的画虚框，没找到出处的画虚线，表下说明", () => {
        expect(
            marks([
                ["65.7", { numbers: true }],
                ["58.0", {}],
                ["61.2", LOST],
            ]),
        ).toEqual({
            cells: [
                ["p.3", false, false],
                ["p.3", true, false],
                [undefined, false, true],
            ],
            key: [
                `${s.marks.mismatch} ${s.mismatch}`,
                `${s.marks.missing} ${s.missing}`,
            ],
        });
    });

    it("文字格：引文里一个数也没有才画虚框，没找到出处的写在格子里", () => {
        const { cells } = marks([
            [
                "用 87M 的学生替代 304M 的教师",
                { said: [said("87M"), said("304M", "page")] },
            ],
            ["比官方榜单的 56.4 略低一点", { said: [said("56.4", "page")] }],
            ["先蒸馏，再微调", LOST],
        ]);
        expect(cells).toEqual([
            ["p.3", false, false],
            ["p.3", true, false],
            [s.missing, false, false],
        ]);
    });
});
