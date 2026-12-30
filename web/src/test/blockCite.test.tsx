// @vitest-environment jsdom
// 出处标签：写什么字、什么时候看原句、点了去哪里。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    api,
    type Block,
    type Cite,
    type LinesBlock,
    type ProseBlock,
    type StatsBlock,
} from "../api/client";
import BlockView, { BlockList, type BlockContext } from "../blocks/BlockView";
import { s } from "../blocks/strings";
import { card } from "./_papers";
import { flush } from "./_taskkit";
import { mountToBody } from "./helpers";

/** 有通行名字的论文；没有时短称呼就是题目 */
const paper = (key: string, title: string, nick = "") =>
    card(key, { title, nick, short: nick || title });
const cite = (over: Partial<Cite> = {}): Cite => ({
    paper: "arxiv:1",
    page: 7,
    quote: "Coverage explains 0.13 points.",
    found: true,
    numbers: false,
    said: [],
    ...over,
});
const PAPERS: BlockContext["papers"] = {
    "arxiv:1": paper("arxiv:1", "Agentless: Demystifying Agents", "Agentless"),
    "arxiv:2": paper("arxiv:2", "Cost-Aware Pretraining"),
};
const prose = (text: string, cites: Cite[]): ProseBlock => ({
    type: "prose",
    text,
    cites,
});

const draw = (block: Block, context: BlockContext = { papers: PAPERS }) => {
    mountToBody(() => <BlockView block={block} context={context} />);
    return [...document.querySelectorAll<HTMLButtonElement>(".bk-cite")];
};
const hovering = () => document.querySelector<HTMLElement>(".bk-cite-card");
const press = (el: Element, key: string) =>
    el.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );

beforeEach(() => {
    vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({ ok: false })),
    );
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("标签上的字", () => {
    it("只谈一篇论文时只写页码", () => {
        const chips = draw(prose("一句话[1]。", [cite()]), {
            papers: { "arxiv:1": PAPERS["arxiv:1"] },
        });
        expect(chips.map((chip) => chip.textContent)).toEqual(["p.7"]);
    });

    it("念给读屏软件听时，当前这篇只说页码，别的论文说明是哪篇", () => {
        const chips = draw(
            prose("甲[1]。乙[2]。", [
                cite(),
                cite({ paper: "arxiv:2", page: 3 }),
            ]),
            { papers: PAPERS, current: PAPERS["arxiv:1"] },
        );
        expect(chips.map((chip) => chip.getAttribute("aria-label"))).toEqual([
            s.openCite("", 7),
            s.openCite("Cost-Aware Pretraining", 3),
        ]);
    });

    it("谈几篇时，正文里换了论文才写名字", () => {
        const chips = draw(
            prose("甲[1]。乙[2]。丙[3]。", [
                cite(),
                cite({ page: 9 }),
                cite({ paper: "arxiv:2", page: 3 }),
            ]),
        );
        expect(chips.map((chip) => chip.textContent)).toEqual([
            "Agentless p.7",
            "p.9",
            "Cost-Aware Pretraining p.3",
        ]);
    });

    const other = cite({ paper: "arxiv:2", page: 3 });
    const label = (cell: Element | null) =>
        cell?.querySelector(".bk-cite")?.textContent;

    it("这句话自己说清了是哪篇，只写页码；同时提到两篇的要写明", () => {
        const chips = draw(
            prose(
                "Agentless 只要一步[1]。Cost-Aware Pretraining 先算成本[2]。" +
                    "和 Agentless 比，Cost-Aware Pretraining 更省[3]。",
                [cite(), other, cite({ paper: "arxiv:2", page: 5 })],
            ),
        );
        expect(chips.map((chip) => chip.textContent)).toEqual([
            "p.7",
            "p.3",
            "Cost-Aware Pretraining p.5",
        ]);
    });

    it("段首小标题已经写着是哪篇时，这一段都只写页码", () => {
        const chips = draw(
            prose("**《Agentless》** 和 Cost-Aware Pretraining 一样[1]。", [
                cite(),
            ]),
        );
        expect(chips.map((chip) => chip.textContent)).toEqual(["p.7"]);
    });

    it("整篇只引用一篇时，写过一次名字，后面的块都只写页码", () => {
        const root = mountToBody(() => (
            <BlockList
                blocks={[
                    prose("一句话[1]。", [cite()]),
                    prose("又一句[1]。", [cite({ page: 8 })]),
                ]}
                context={{ papers: PAPERS }}
            />
        ));
        const chips = [...root.querySelectorAll(".bk-cite")];
        expect(chips.map((chip) => chip.textContent)).toEqual([
            "Agentless p.7",
            "p.8",
        ]);
    });

    it("这句话说的是甲，数字却出自乙，要写明是乙", () => {
        const chips = draw(
            prose("训练更省[1]。Agentless 的成绩在这里也有[2]。", [
                other,
                cite({ paper: "arxiv:2", page: 5 }),
            ]),
        );
        expect(chips[1].textContent).toBe("Cost-Aware Pretraining p.5");
    });

    it("这一列就是那篇论文时只写页码，出自别的论文时写名字", () => {
        draw({
            type: "table",
            omitted: 0,
            title: "",
            note: "",
            columns: ["甲", "乙"].map((name, i) => ({
                label: name,
                paper: `arxiv:${i + 1}`,
                align: "left",
            })),
            rows: [
                {
                    label: "做法",
                    highlight: false,
                    cells: [cite(), cite()].map((found) => ({
                        text: "先算成本",
                        mark: "",
                        cite: found,
                    })),
                },
            ],
        });
        const cells = [...document.querySelectorAll("tbody td")];
        expect(cells.map(label)).toEqual(["p.7", "Agentless p.7"]);
    });

    it("条形图按论文分组时只写页码", () => {
        draw({
            type: "bars",
            omitted: 0,
            title: "",
            unit: "%",
            better: "higher",
            note: "",
            items: [
                ["Agentless", "arxiv:1"],
                ["Cost-Aware", "arxiv:2"],
            ].map(([group, key], i) => ({
                label: "准确率",
                group,
                value: 50 + i,
                highlight: false,
                cite: cite({ paper: key, page: 7 + i }),
            })),
        });
        const bars = [...document.querySelectorAll(".bk-bar")];
        expect(bars.map(label)).toEqual(["p.7", "p.8"]);
    });

    const charted = (title: string, ...cites: Cite[]): Block => ({
        type: "bars",
        omitted: 0,
        title,
        unit: "ms",
        better: "lower",
        note: "",
        items: cites.map((cite, i) => ({
            label: ["甲", "乙"][i],
            group: "",
            value: i + 1,
            highlight: false,
            cite,
        })),
    });
    const words = (chips: Element[]) => chips.map((chip) => chip.textContent);

    it("图表里的数都出自同一篇时各自只写页码，论文的名字写在图下", () => {
        const pages = [cite(), cite({ page: 8 })];
        expect(words(draw(charted("甲更快", ...pages)))).toEqual([
            "p.7",
            "p.8",
        ]);
        expect(document.querySelector(".bk-from")?.textContent).toBe(
            `${s.from("")}Agentless`,
        );
    });

    it("图的标题说清了是哪篇时，图下也不再写", () => {
        const pages = [cite(), cite({ page: 8 })];
        draw(charted("Agentless 里甲更快", ...pages));
        expect(document.querySelector(".bk-from")).toBeNull();
    });

    it("图表里的数出自几篇时，每一处都写名字", () => {
        expect(words(draw(charted("甲更快", cite(), other)))).toEqual([
            "Agentless p.7",
            "Cost-Aware Pretraining p.3",
        ]);
    });

    it("相邻又同页的几处合成一个", () => {
        const chips = draw(
            prose("一句话[1][2]。", [cite(), cite({ quote: "Another." })]),
        );
        expect(chips).toHaveLength(1);
    });

    it("隔着别的页也合成一个，几页按先后排", () => {
        const chips = draw(
            prose("一句话[1][2][3]。", [
                cite({ page: 9 }),
                cite(),
                cite({ page: 9, quote: "Another." }),
            ]),
            { papers: { "arxiv:1": PAPERS["arxiv:1"] } },
        );
        expect(chips.map((chip) => chip.textContent)).toEqual(["p.7", "p.9"]);
    });

    it("几个大数字都在同一页时合成一处，写明每个都是", () => {
        draw({
            type: "stats",
            omitted: 0,
            title: "",
            items: ["首字", "端到端"].map((label) => ({
                value: "128",
                unit: "ms",
                label,
                note: "原先 212",
                cite: cite({ numbers: true }),
            })),
        });
        expect(document.querySelectorAll(".bk-cite")).toHaveLength(1);
        expect(document.querySelector(".bk-note")?.textContent).toBe(
            `${s.allFrom} Agentless p.7`,
        );
    });

    it("在摘要里的写摘要，没在原文里找到的写明没找到", () => {
        const chips = draw(
            prose("甲[1]。乙[2]。", [
                cite({ page: null }),
                cite({ found: false }),
            ]),
        );
        expect(chips.map((chip) => chip.textContent)).toEqual([
            `Agentless ${s.abstract}`,
            s.missing,
        ]);
    });

    it("并列的几处只要有一处找到，就只写找到的", () => {
        const lost = cite({ found: false, page: null, quote: "" });
        const chips = draw(prose("甲[1][2]。乙[2][2]。", [cite(), lost]));
        expect(chips.map((chip) => chip.textContent)).toEqual([
            "Agentless p.7",
            s.missing,
        ]);
    });
});

describe("看原句", () => {
    it("键盘走到标签上不弹出，按空格才看，再按收起", async () => {
        const [chip] = draw(prose("一句话[1]。", [cite()]));
        chip.focus();
        await flush();
        expect(hovering()).toBeNull();
        press(chip, " ");
        await flush();
        expect(hovering()?.textContent).toContain(
            "Coverage explains 0.13 points.",
        );
        expect(hovering()?.textContent).toContain(s.found(7));
        expect(chip.getAttribute("aria-describedby")).toBe(hovering()?.id);
        press(chip, " ");
        await flush();
        expect(hovering()).toBeNull();
    });

    it("用键盘打开的，焦点一走就收起", async () => {
        const [chip] = draw(prose("一句话[1]。", [cite()]));
        chip.focus();
        press(chip, " ");
        await flush();
        expect(hovering()).not.toBeNull();
        chip.blur();
        expect(hovering()).toBeNull();
    });

    const inLibrary: BlockContext = {
        papers: { "arxiv:1": { ...PAPERS["arxiv:1"], task_id: "t1" } },
    };

    it("译稿里有这句时，给它在那一页上的前后文，和这几句的译文", async () => {
        const quote = "Coverage explains 0.13 points.";
        const asked = vi.spyOn(api, "passageContext").mockResolvedValue({
            before: `${"Far away. ".repeat(40)}We fit both. `,
            quote,
            after: " The rest is noise.",
            translation: "覆盖率能解释0.13个点。",
        });
        const [chip] = draw(prose("一句话[1]。", [cite()]), inLibrary);
        press(chip, " ");
        await flush();
        expect(asked).toHaveBeenCalledWith("t1", 7, quote);
        const said = hovering()!.querySelector("blockquote")!;
        expect(said.textContent).toMatch(/^…\S.* We fit both\. Coverage/);
        expect(said.textContent).toMatch(/points\. The rest is noise\.$/);
        expect(said.querySelector("mark")?.textContent).toBe(quote);
        expect(hovering()!.querySelector(".bk-cite-zh")?.textContent).toBe(
            "覆盖率能解释0.13个点。",
        );
    });

    it("译稿里找不到这句时，给原文那一块的截图", async () => {
        vi.stubGlobal(
            "Image",
            class {
                onload = () => {};
                set src(_: string) {
                    this.onload();
                }
            },
        );
        const [chip] = draw(prose("一句话[1]。", [cite()]), inLibrary);
        press(chip, " ");
        await flush();
        expect(hovering()?.querySelector("img")?.getAttribute("src")).toBe(
            api.passageUrl("t1", 7, "Coverage explains 0.13 points."),
        );
    });
});

describe("没在原文里找到的出处", () => {
    const open = async (quote: string) => {
        const onCite = vi.fn();
        const onPoint = vi.fn();
        const lost = cite({ found: false, page: null, paper: "", quote });
        const [chip] = draw(prose("一句话[1]。", [lost]), {
            papers: PAPERS,
            onCite,
            onPoint,
            citeAction: "在原文里看",
        });
        chip.dispatchEvent(new Event("pointerenter"));
        chip.click();
        await flush();
        expect(onCite).not.toHaveBeenCalled();
        expect(onPoint).not.toHaveBeenCalled();
        expect(hovering()?.querySelector("button")).toBeNull();
        return {
            said: hovering()?.querySelector("blockquote")?.textContent,
            foot: hovering()?.querySelector(".bk-cite-foot p")?.textContent,
        };
    };

    it("点开给看助手写的那句，说明没找到，也没有地方可去", async () => {
        expect(await open("A made-up line.")).toEqual({
            said: "A made-up line.",
            foot: s.notInPaper,
        });
    });

    it("助手没写原话时照实说", async () => {
        expect(await open("")).toEqual({ said: undefined, foot: s.noQuote });
    });
});

describe("眼前没有原文的页面", () => {
    const go = () => hovering()?.querySelector("button");
    const open = () => {
        const onCite = vi.fn();
        const [chip] = draw(prose("一句话[1]。", [cite()]), {
            papers: PAPERS,
            onCite,
            citeAction: "在原文里看",
        });
        return { chip, onCite };
    };

    it("点标签先留住原句，点卡片里的按钮才过去", async () => {
        const { chip, onCite } = open();
        chip.dispatchEvent(
            new MouseEvent("click", { bubbles: true, detail: 1 }),
        );
        await flush();
        expect(hovering()?.textContent).toContain(
            "Coverage explains 0.13 points.",
        );
        expect(onCite).not.toHaveBeenCalled();
        expect(go()).not.toBe(document.activeElement);
        go()!.click();
        expect(onCite).toHaveBeenCalledOnce();
        expect(hovering()).toBeNull();
    });

    it("用键盘点开就停在按钮上，Esc 收起后回到标签，不惊动页面", async () => {
        const { chip, onCite } = open();
        const outside = vi.fn();
        window.addEventListener("keydown", outside);
        chip.focus();
        chip.click();
        await flush();
        expect(document.activeElement).toBe(go());
        press(go()!, "Escape");
        expect(hovering()).toBeNull();
        expect(document.activeElement).toBe(chip);
        expect(outside).not.toHaveBeenCalled();
        expect(onCite).not.toHaveBeenCalled();
        window.removeEventListener("keydown", outside);
    });
});

describe("核对到了哪一步", () => {
    const stat = (over: Partial<Cite>): StatsBlock => ({
        type: "stats",
        omitted: 0,
        title: "",
        items: [
            {
                value: "0.13",
                unit: "",
                label: "R²",
                note: "基线 0.02",
                cite: cite(over),
            },
        ],
    });
    const footOf = async (block: Block) => {
        const [chip] = draw(block);
        press(chip, " ");
        await flush();
        return hovering()?.querySelector(".bk-cite-foot p")?.textContent;
    };

    const said = () =>
        [...hovering()!.querySelectorAll("mark b")].map((b) => b.textContent);
    const loose = (chip: Element) => chip.classList.contains("bk-mismatch");

    it("引文里就有这个数：照实说，并在引文里标出来", async () => {
        expect(await footOf(stat({ numbers: true }))).toBe(
            s.found(7) + s.pause + s.numbersIn(1),
        );
        expect(said()).toEqual(["0.13"]);
        expect(document.querySelector(".bk-key")).toBeNull();
    });

    it("引文里没有这个数：标签画成虚框，图下说明虚框的意思", async () => {
        const quote = "Coverage explains part of it.";
        const [chip] = draw(stat({ quote }));
        expect(loose(chip)).toBe(true);
        expect(chip.getAttribute("aria-label")).toContain(s.mismatch);
        expect(document.querySelector(".bk-key")?.textContent).toBe(
            `${s.marks.mismatch} ${s.mismatch}`,
        );
        document.body.replaceChildren();
        expect(await footOf(stat({ quote }))).toBe(
            s.found(7) + s.pause + s.numberOut,
        );
        expect(said()).toEqual([]);
    });

    it("数在引文里却没有核对上，是引了别的一行", async () => {
        expect(await footOf(stat({ quote: "Teacher 0.13 61.2" }))).toBe(
            s.found(7) + s.pause + s.otherRow,
        );
    });

    it("同一页的几个数里有一个对不上，各写各的出处，不合成一处", () => {
        const items = [true, false].map((numbers) => ({
            ...stat({ numbers }).items[0],
            label: String(numbers),
        }));
        const chips = draw({ type: "stats", omitted: 0, title: "", items });
        expect(chips.map(loose)).toEqual([false, true]);
    });

    describe("一句话里的数", () => {
        const say = async (text: string, ...cites: Partial<Cite>[]) => {
            const chips = draw(prose(text, cites.map(cite)));
            press(chips[0], " ");
            await flush();
            return {
                foot: hovering()?.querySelector(".bk-cite-foot p")?.textContent,
                loose: chips.map(loose),
            };
        };
        const found = s.found(7);

        it("一个也没写在引文里，画虚框并点出是哪几个", async () => {
            expect(await say("快了 2.15 倍，省 35.5%[1]。", {})).toEqual({
                foot: found + s.pause + s.lacks(["2.15", "35.5%"]),
                loose: [true],
            });
        });

        it("写着其中一个就不画虚框，缺的那个仍在卡片里说", async () => {
            expect(
                await say("系数 0.13，参数 304M[1]。", { numbers: false }),
            ).toEqual({
                foot: found + s.pause + s.lacks(["304M"]),
                loose: [false],
            });
        });

        it("没说到实测值时不提数字：前一句的、名字里的和整数都不算", async () => {
            expect(
                await say("快了 2.15 倍。GPT-4.15 在 3 组里都更稳[1]。", {}),
            ).toEqual({ foot: found, loose: [false] });
        });

        it("并列的几处引文合起来看", async () => {
            const page = { page: 9, quote: "It takes 128.2 hours." };
            expect(await say("训练要 128.2 小时[1][2]。", {}, page)).toEqual({
                foot: found,
                loose: [false, false],
            });
        });
    });

    it("整张图的数都印在那一页", async () => {
        const lines = (numbers: boolean): LinesBlock => ({
            type: "lines",
            omitted: 0,
            title: "随规模变化",
            x_label: "",
            x_scale: "linear",
            y_label: "",
            note: "",
            series: [
                {
                    name: "甲",
                    highlight: true,
                    points: [
                        { x: 1, y: 1 },
                        { x: 2, y: 3 },
                    ],
                },
            ],
            cite: cite({ numbers }),
        });
        expect(await footOf(lines(true))).toBe(s.chartPrinted(7));
        document.body.replaceChildren();
        expect(await footOf(lines(false))).toBe(s.dataFrom(7));
    });
});

describe("和所在页面配合", () => {
    const [first, second] = [cite(), cite({ quote: "Another." })];
    const target = ({ paper, page, quote }: Cite) => ({ paper, page, quote });

    it("点标签交给所在页面处理，并在一起的几句都给出去", () => {
        const onCite = vi.fn();
        const context = { papers: PAPERS, onCite };
        const [chip] = draw(prose("一句话[1]。", [first]), context);
        chip.click();
        expect(onCite).toHaveBeenLastCalledWith(target(first), []);
        document.body.replaceChildren();
        const [merged] = draw(
            prose("一句话[1][2]。", [first, second]),
            context,
        );
        merged.click();
        expect(onCite).toHaveBeenLastCalledWith(target(first), [
            target(second),
        ]);
    });

    it("没有接管时打开阅读器那一页", () => {
        const [chip] = draw(prose("一句话[1]。", [first]), {
            papers: { "arxiv:1": { ...PAPERS["arxiv:1"], task_id: "t1" } },
        });
        chip.click();
        expect(location.hash).toContain("t1");
        expect(location.hash).toContain("7");
    });

    it("指着标签时说出是哪一处，移开时说已经移开", () => {
        const onPoint = vi.fn();
        const [chip] = draw(prose("一句话[1]。", [first]), {
            papers: PAPERS,
            onPoint,
        });
        chip.dispatchEvent(new Event("pointerenter"));
        expect(onPoint).toHaveBeenLastCalledWith(target(first));
        chip.dispatchEvent(new Event("pointerleave"));
        expect(onPoint).toHaveBeenLastCalledWith();
    });

    it("在别处看着一篇论文时，只有它的标签亮着", () => {
        const chips = draw(
            prose("甲[1]。乙[2]。", [first, cite({ paper: "arxiv:2" })]),
            { papers: PAPERS, lit: "arxiv:2" },
        );
        expect(chips.map((chip) => "lit" in chip.dataset)).toEqual([
            false,
            true,
        ]);
    });
});
