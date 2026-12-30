// @vitest-environment jsdom
// 出处标签：写什么字、什么时候看原句、点了去哪里。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    api,
    type Block,
    type Cite,
    type LinesBlock,
    type ProseBlock,
    type Said,
    type StatsBlock,
} from "../api/client";
import BlockView, { BlockList, type BlockContext } from "../blocks/BlockView";
import { s } from "../blocks/strings";
import { card } from "./_papers";
import { flush } from "./_taskkit";
import { mountToBody } from "./helpers";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

type Why = Said["why"];

/** 有通行名字的论文；没有时短称呼就是题目 */
const paper = (key: string, title: string, nick = "") => {
    const short = nick || title;
    return card(key, { title, nick, short, short_zh: short });
};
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

    it("公式的出处跟在说明的最后一句后面，标题说清了是哪篇就只写页码", () => {
        const chipOf = (title: string, text: string) =>
            draw({
                type: "equation",
                title,
                latex: "a+b",
                terms: [],
                text,
                cite: cite(),
            }).at(-1)!;
        const chip = chipOf("甲的目标", "先说一句。再说一句。");
        expect(chip.textContent).toBe("Agentless p.7");
        expect(chip.closest("p")?.textContent).toMatch(/^先说.*再说.*p\.7$/);
        expect(chipOf("Agentless 的目标", "一句。").textContent).toBe("p.7");
        expect(chipOf("甲的目标", "").textContent).toBe("Agentless p.7");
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
        for (const each of ["passageContext", "passageTable"] as const)
            vi.spyOn(api, each).mockRejectedValue(new Error("404"));
        vi.stubGlobal(
            "Image",
            class {
                onload = () => {};
                set src(_: string) {
                    this.onload();
                }
            },
        );
        const quote = "Nowhere in the draft.";
        const [chip] = draw(prose("一句话[1]。", [cite({ quote })]), inLibrary);
        press(chip, " ");
        await flush();
        expect(hovering()?.querySelector("img")?.getAttribute("src")).toBe(
            api.passageUrl("t1", 7, quote),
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

    /** 卡片里标出来的数 */
    const bold = () =>
        [...hovering()!.querySelectorAll("mark b")].map((b) => b.textContent);
    const loose = (chip: Element) => chip.classList.contains("bk-mismatch");
    /** 服务端核对一个数的结论：正文里怎样写，哪里对不上，引文里怎样写 */
    const said = (text: string, why: Why = "", written = ""): Said => ({
        text,
        written: written || (why ? "" : text),
        why,
    });
    const found = s.found(7);

    it("引文里就有这个数：照实说，并在引文里标出来", async () => {
        const good = { numbers: true, said: [said("0.13")] };
        expect(await footOf(stat(good))).toBe(found + s.pause + s.numbersIn(1));
        expect(bold()).toEqual(["0.13"]);
        expect(document.querySelector(".bk-key")).toBeNull();
    });

    it("引文里没有这个数：标签画成虚框，图下说明虚框的意思", () => {
        const [chip] = draw(stat({ said: [said("0.13", "page")] }));
        expect(loose(chip)).toBe(true);
        expect(chip.getAttribute("aria-label")).toContain(s.mismatch);
        expect(document.querySelector(".bk-key")?.textContent).toBe(
            `${s.marks.mismatch} ${s.mismatch}`,
        );
    });

    it.each<[Why, string, string]>([
        ["unit", "8.0%", "，但单位不同，引文里写的是 8.0%"],
        ["sign", "−8.0", "，但正负相反，引文里写的是 −8.0"],
        ["row", "8.0", "，但引文里的这个数说的像是别的一项"],
        ["page", "", "，但这个数不在引文里，印在同一页别处"],
        ["absent", "", "，但引文里没有这个数"],
    ])("对不上的原因各说各的：%s", async (why, written, reason) => {
        const quote = `The gain is ${written || "small"} over 18.0% here.`;
        const block = stat({ quote, said: [said("8.0 倍", why, written)] });
        expect(await footOf(block)).toBe(found + reason);
        expect(bold()).toEqual(written ? [written] : []);
    });

    it("早先存下的回答没有写明原因，只说引文里没有这个数", async () => {
        expect(await footOf(stat({}))).toBe(found + s.but(s.why.absent("")));
    });

    it("散点的数按整页核对，不说成印在引文里", async () => {
        const good = { numbers: true, said: [said("0.13", "page")] };
        expect(await footOf(stat(good))).toBe(
            found + s.pause + s.numbersOnPage(1),
        );
    });

    it("标出来的是说到的那个数，不是别的数里的一截", async () => {
        const quote = "T8.0 gains 8.0 % over 18.0% and 8.05%.";
        const good = [said("8.0%")];
        await footOf(stat({ quote, numbers: true, said: good }));
        expect(bold()).toEqual(["8.0 %"]);
        expect(hovering()!.querySelector("mark")!.textContent).toBe(quote);
    });

    it("英文写出的数也标，别的词里的一截不标", async () => {
        const quote = "It is twice as fast, and halves the cost.";
        const good = [said("2 倍", "", "twice"), said("0.5", "", "half")];
        await footOf(stat({ quote, numbers: true, said: good }));
        expect(bold()).toEqual(["twice"]);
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
        const say = (text: string, ...cites: Partial<Cite>[]) =>
            draw(prose(text, cites.map(cite)));
        const foot = async (chip: HTMLElement) => {
            press(chip, " ");
            await flush();
            const words = hovering()!.querySelector(".bk-cite-foot p")!;
            return words.textContent;
        };

        it("一个也没写在引文里，画虚框并点出是哪几个", async () => {
            const [chip] = say("快了 2.15 倍，省 35.5%[1]。", {
                said: [said("2.15 倍", "absent"), said("35.5%", "absent")],
            });
            expect(loose(chip)).toBe(true);
            expect(await foot(chip)).toBe(
                found + s.but(s.why.absent("2.15 倍、35.5%")),
            );
        });

        it("写着其中一个就不画虚框，缺的那个仍在卡片里说", async () => {
            const [chip] = say("系数 0.13，参数 304M[1]。", {
                said: [said("0.13"), said("304M", "absent")],
            });
            expect(loose(chip)).toBe(false);
            expect(await foot(chip)).toBe(found + s.but(s.why.absent("304M")));
            expect(bold()).toEqual(["0.13"]);
        });

        it("写错单位的，旁边的数都对也要标，两种毛病各说一句", async () => {
            const [chip] = say("系数 0.13，快了 8.0 倍，省 3.5G[1]。", {
                said: [
                    said("0.13"),
                    said("3.5G", "page"),
                    said("8.0 倍", "unit", "8.0%"),
                ],
            });
            expect(loose(chip)).toBe(true);
            expect(await foot(chip)).toBe(
                found +
                    "，但“8.0 倍”单位不同，引文里写的是 8.0%；3.5G 不在引文里，印在同一页别处",
            );
        });

        it("同一处出处配着两句话时，各说各的数", async () => {
            const chips = say("省 35%[1]。快了 5%[1]。", {
                said: [said("35%"), said("5%", "sign", "−5%")],
            });
            expect(chips.map(loose)).toEqual([false, true]);
            expect(await foot(chips[0])).toBe(found);
        });

        it("同一页的两句引文里都没有的数只说一次", async () => {
            const lost = { said: [said("271M", "absent")] };
            const [chip] = say("用了 271M 个参数[1][2]。", lost, {
                ...lost,
                quote: "另一句",
            });
            expect(await foot(chip)).toBe(found + s.but(s.why.absent("271M")));
        });

        it("早先存下的回答没有写明原因，就不提", async () => {
            const [chip] = say("快了 2.15 倍[1]。", {});
            expect(loose(chip)).toBe(false);
            expect(await foot(chip)).toBe(found);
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
