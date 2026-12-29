// @vitest-environment jsdom
// 出处标签：写什么字、什么时候看原句、点了去哪里。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    api,
    type Block,
    type Cite,
    type LinesBlock,
    type PaperCard,
    type ProseBlock,
    type StatsBlock,
} from "../api/client";
import BlockView, { type BlockContext } from "../blocks/BlockView";
import { s } from "../blocks/strings";
import { flush } from "./_taskkit";
import { mountToBody } from "./helpers";

const paper = (key: string, title: string, over: Partial<PaperCard> = {}) =>
    ({
        key,
        title,
        authors: ["Ada Lovelace"],
        published: "2026-01-02",
        ...over,
    }) as PaperCard;
const cite = (over: Partial<Cite> = {}): Cite => ({
    paper: "arxiv:1",
    page: 7,
    quote: "Coverage explains 0.13 points.",
    found: true,
    numbers: false,
    ...over,
});
const PAPERS: BlockContext["papers"] = {
    "arxiv:1": paper("arxiv:1", "Agentless: Demystifying Agents"),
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
const card = () => document.querySelector<HTMLElement>(".bk-cite-card");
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
            "Lovelace 2026 p.3",
        ]);
    });

    it("相邻又同页的几处合成一个", () => {
        const chips = draw(
            prose("一句话[1][2]。", [cite(), cite({ quote: "Another." })]),
        );
        expect(chips).toHaveLength(1);
    });

    it("在摘要里的写摘要，没对上原文的不出标签", () => {
        const chips = draw(
            prose("甲[1]。乙[2]。", [
                cite({ page: null }),
                cite({ found: false }),
            ]),
        );
        expect(chips.map((chip) => chip.textContent)).toEqual([
            `Agentless ${s.abstract}`,
        ]);
    });
});

describe("看原句", () => {
    it("键盘走到标签上不弹出，按空格才看，再按收起", async () => {
        const [chip] = draw(prose("一句话[1]。", [cite()]));
        chip.focus();
        await flush();
        expect(card()).toBeNull();
        press(chip, " ");
        await flush();
        expect(card()?.textContent).toContain("Coverage explains 0.13 points.");
        expect(card()?.textContent).toContain(s.found(7));
        expect(chip.getAttribute("aria-describedby")).toBe(card()?.id);
        press(chip, " ");
        await flush();
        expect(card()).toBeNull();
    });

    it("用键盘打开的，焦点一走就收起", async () => {
        const [chip] = draw(prose("一句话[1]。", [cite()]));
        chip.focus();
        press(chip, " ");
        await flush();
        expect(card()).not.toBeNull();
        chip.blur();
        expect(card()).toBeNull();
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
        const [chip] = draw(prose("一句话[1]。", [cite()]), {
            papers: { "arxiv:1": { ...PAPERS["arxiv:1"], task_id: "t1" } },
        });
        press(chip, " ");
        await flush();
        expect(card()?.querySelector("img")?.getAttribute("src")).toBe(
            api.passageUrl("t1", 7, "Coverage explains 0.13 points."),
        );
    });
});

describe("眼前没有原文的页面", () => {
    const go = () => card()?.querySelector("button");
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
        expect(card()?.textContent).toContain("Coverage explains 0.13 points.");
        expect(onCite).not.toHaveBeenCalled();
        expect(go()).not.toBe(document.activeElement);
        go()!.click();
        expect(onCite).toHaveBeenCalledOnce();
        expect(card()).toBeNull();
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
        expect(card()).toBeNull();
        expect(document.activeElement).toBe(chip);
        expect(outside).not.toHaveBeenCalled();
        expect(onCite).not.toHaveBeenCalled();
        window.removeEventListener("keydown", outside);
    });
});

describe("核对到了哪一步", () => {
    const stat = (over: Partial<Cite>): StatsBlock => ({
        type: "stats",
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
        return card()?.querySelector(".bk-cite-foot p")?.textContent;
    };

    it("引文里就有这个数", async () => {
        expect(await footOf(stat({ numbers: true }))).toBe(s.foundNumbers(7));
    });

    it("引文里没有、印在同一页别处", async () => {
        expect(await footOf(stat({ numbers: false }))).toBe(s.numberNearby(7));
    });

    it("整张图的数都印在那一页", async () => {
        const lines = (numbers: boolean): LinesBlock => ({
            type: "lines",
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
