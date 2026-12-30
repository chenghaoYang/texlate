// @vitest-environment jsdom
// 出处落在表格里时画出原表：标出哪一行、哪一格；停在图上的一点、一个数上也能看到同一张。
import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from "vitest";
import { tableWith } from "../../fixtures/passages";
import {
    api,
    type Block,
    type Cite,
    type PassageTable,
    type Said,
} from "../api/client";
import BlockView from "../blocks/BlockView";
import { s } from "../blocks/strings";
import { card } from "./_papers";
import { mountToBody, unmountLast } from "./helpers";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

/** 看过的证据会留着；每条测试换一篇，各看各的 */
let task = 0;
const said = (written: string, why: Said["why"] = ""): Said => ({
    text: written,
    written,
    why,
});
/** 引文是原表里的一整行，说到其中一个数 */
const row = (
    quote: string,
    number: string,
    over: Partial<Cite> = {},
): Cite => ({
    paper: "arxiv:1",
    page: 9,
    quote,
    found: true,
    numbers: true,
    said: [said(number)],
    ...over,
});
const GREEDY = "Greedy decoding 1 71.3 21.9 44.0 8.7 1.2";
const VOTING = "Majority voting 64 84.0 31.6 55.5 17.3 3.1";
const UNIFORM = "Uniform budget 64 86.2 36.4 59.2 19.8 3.4";

const bars = (...cites: (Cite | null)[]): Block => ({
    type: "bars",
    omitted: 0,
    title: "难题",
    unit: "%",
    better: "higher",
    note: "",
    items: cites.map((cite, i) => ({
        label: `第${i + 1}种`,
        value: Number(cite?.said[0].written ?? 50),
        group: "",
        highlight: false,
        cite,
    })),
});
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const draw = async (block: Block) => {
    const papers = { "arxiv:1": card("arxiv:1", { task_id: `t${++task}` }) };
    mountToBody(() => <BlockView block={block} context={{ papers }} />);
    // 上一条测试刚关掉的卡片不该影响这一条
    await wait(1000);
};
const press = (el: Element, key: string) =>
    el.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
const point = (el: Element, type: "enter" | "move" | "leave") =>
    el.dispatchEvent(new Event(`pointer${type}`, { bubbles: type === "move" }));
const shown = () => document.querySelector<HTMLElement>(".bk-cite-card");
const texts = (selector: string) =>
    [...(shown()?.querySelectorAll(selector) ?? [])].map(
        (el) => el.textContent,
    );
/** 原表里标出来的地方 */
const marked = () => ({
    rows: texts(".quoted > :first-child"),
    cells: texts(".said"),
    heads: texts(".over"),
});
const foot = () => shown()?.querySelector(".bk-cite-foot p")?.textContent;

beforeAll(() => void vi.useFakeTimers());
afterAll(() => void vi.useRealTimers());
let asked: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
    vi.spyOn(api, "passageContext").mockRejectedValue(new Error("404"));
    asked = vi
        .spyOn(api, "passageTable")
        .mockImplementation(async (_, page, quotes) => {
            const found = tableWith(page, quotes);
            if (!found) throw new Error("404");
            return found;
        });
});
afterEach(() => {
    unmountLast();
    vi.restoreAllMocks();
});

const chip = () => document.querySelector<HTMLButtonElement>(".bk-cite")!;
const open = async (block: Block) => {
    await draw(block);
    press(chip(), " ");
    await wait(0);
};
/** 一句话把几处引文说到的数都写出来 */
const prose = (...cites: Cite[]): Block => ({
    type: "prose",
    text: `难题上是${cites.map(({ said }) => said[0].text).join("、")}${cites.map((_, i) => `[${i + 1}]`).join("")}。`,
    cites,
});

describe("引文是表格里的一行", () => {
    it("画出原表，标出那一行、说到的一格和它的两层表头，写明是哪张表", async () => {
        await open(prose(row(VOTING, "31.6")));
        expect(marked()).toEqual({
            rows: ["Majority voting"],
            cells: ["31.6"],
            heads: ["MATH-500", "Hard"],
        });
        expect(foot()).toBe(s.tableOn("表", "6", 9));
        expect(shown()!.querySelector("blockquote")).toBeNull();
    });

    it("念给读屏软件听的只有哪一行、哪一列和数值", async () => {
        await open(prose(row(VOTING, "31.6")));
        const frame = shown()!.querySelector(".bk-origin")!;
        expect(frame.getAttribute("aria-hidden")).toBe("true");
        expect(shown()!.querySelector(".screen-reader")?.textContent).toBe(
            "Majority voting，MATH-500 Hard：31.6",
        );
    });

    it("同一页的几句都在这张表里时，几行一起标", async () => {
        await open(prose(row(GREEDY, "21.9"), row(UNIFORM, "36.4")));
        expect(asked).toHaveBeenCalledExactlyOnceWith(`t${task}`, 9, [
            GREEDY,
            UNIFORM,
        ]);
        expect(marked()).toMatchObject({
            rows: ["Greedy decoding", "Uniform budget"],
            cells: ["21.9", "36.4"],
        });
    });

    it("数和引文对不上时照样画出那一行，不标格子，说明原因", async () => {
        await open(
            prose(
                row(VOTING, "", {
                    numbers: false,
                    said: [said("99", "absent")],
                }),
            ),
        );
        expect(marked()).toMatchObject({
            rows: ["Majority voting"],
            cells: [],
        });
        expect(foot()).toBe(
            s.tableOn("表", "6", 9) + s.but(s.why.absent("99")),
        );
    });

    it("省略的几行画一个省略号，跨过它的合并格跟着长一行", async () => {
        const cell = (text: string, rows?: number) => ({ en: [text], rows });
        asked.mockResolvedValue({
            kind: "table",
            name: null,
            number: "",
            caption: null,
            table: {
                type: "table",
                id: "t",
                align: ["l", "l", "r"],
                head: 1,
                rows: [
                    { cells: [cell("Set"), cell("Model"), cell("Acc")] },
                    { cells: [cell("Dev", 2), cell("A"), cell("51.0")] },
                    { cells: [cell("B"), cell("52.0")] },
                ],
            },
            gaps: [
                { before: 2, rows: 4 },
                { before: 3, rows: 1 },
            ],
            quoted: [2],
            cells: [
                {
                    quote: 0,
                    number: "52.0",
                    row: 2,
                    cell: 1,
                    heads: [{ row: 0, cell: 2 }],
                },
            ],
        } satisfies PassageTable);
        await open(prose(row("B 52.0", "52.0")));
        const lines = [...shown()!.querySelectorAll("tbody tr")];
        expect(lines.map((line) => line.textContent)).toEqual([
            "DevA51.0",
            "⋮",
            "B52.0",
            "⋮",
        ]);
        expect(lines[0].querySelector("td")!.rowSpan).toBe(3);
        expect(marked()).toEqual({
            rows: ["B"],
            cells: ["52.0"],
            heads: ["Acc"],
        });
        expect(foot()).toBe(s.tableOn("表", "", 9));
    });

    it("没有结构可画时给原文那一块的截图", async () => {
        vi.stubGlobal(
            "Image",
            class {
                onload = () => {};
                set src(_: string) {
                    this.onload();
                }
            },
        );
        await open(prose(row("Not in any table 12.5", "12.5")));
        expect(shown()!.querySelector("img")?.getAttribute("src")).toBe(
            api.passageUrl(`t${task}`, 9, "Not in any table 12.5"),
        );
        vi.unstubAllGlobals();
    });
});

describe("停在图上的一点", () => {
    const plot = () => document.querySelector<HTMLElement>(".bk-plot")!;
    const bar = (i: number) => document.querySelectorAll(".bk-bar")[i];
    const aim = (i: number) => {
        point(bar(i), "enter");
        point(bar(i), "move");
    };
    const lit = () =>
        [...document.querySelectorAll(".bk-bar")].findIndex((el) =>
            el.classList.contains("on"),
        );
    const three = bars(
        row(GREEDY, "21.9"),
        row(VOTING, "31.6"),
        row(UNIFORM, "36.4"),
    );

    it("停够了才画出原表，标出这根条的那一格", async () => {
        await draw(three);
        aim(1);
        await wait(390);
        expect(shown()).toBeNull();
        await wait(20);
        expect(marked()).toMatchObject({
            rows: ["Majority voting"],
            cells: ["31.6"],
        });
    });

    it("一根一根扫过去时不弹", async () => {
        await draw(three);
        for (const i of [0, 1, 2, 1, 0]) {
            aim(i);
            await wait(200);
        }
        expect(shown()).toBeNull();
    });

    it("换到另一根，表还是那一张，只有亮着的格子换地方", async () => {
        await draw(three);
        aim(0);
        await wait(400);
        const table = shown()!.querySelector("table");
        aim(2);
        expect(marked().cells).toEqual(["21.9"]);
        await wait(150);
        expect(marked()).toMatchObject({
            rows: ["Uniform budget"],
            cells: ["36.4"],
        });
        expect(shown()!.querySelector("table")).toBe(table);
        expect(asked).toHaveBeenCalledOnce();
    });

    it("去卡片的路上擦过别的条不算；人在卡片里时，图上亮着卡片说的那根", async () => {
        await draw(three);
        aim(0);
        await wait(400);
        aim(1);
        await wait(40);
        aim(2);
        await wait(40);
        point(plot(), "leave");
        expect(lit()).toBe(0);
        await wait(100);
        point(shown()!, "enter");
        await wait(1000);
        expect(marked().cells).toEqual(["21.9"]);
        expect(lit()).toBe(0);
        point(shown()!, "leave");
        await wait(300);
        expect(shown()).toBeNull();
        expect(lit()).toBe(-1);
    });

    it("没有出处的一根不弹", async () => {
        await draw(bars(row(GREEDY, "21.9"), null));
        aim(1);
        await wait(1000);
        expect(shown()).toBeNull();
    });

    it("条末的页码标签不另弹一张", async () => {
        await draw(
            bars(row(GREEDY, "21.9"), row("Elsewhere", "50", { page: 3 })),
        );
        const label = bar(0).querySelector(".bk-cite")!;
        point(bar(0), "enter");
        point(label, "enter");
        point(label, "move");
        await wait(1000);
        // 指针也在这根条上，由整张图来弹
        expect(document.querySelectorAll(".bk-cite-card")).toHaveLength(1);
    });

    it("键盘走到一点按空格看，接着走卡片跟着换；Esc 先收卡片，再放开这一点", async () => {
        await draw(three);
        plot().focus();
        press(plot(), "ArrowDown");
        press(plot(), " ");
        await wait(0);
        expect(marked().cells).toEqual(["21.9"]);
        expect(document.activeElement).toBe(plot());
        press(plot(), "ArrowDown");
        await wait(150);
        expect(marked().cells).toEqual(["31.6"]);
        press(plot(), "Escape");
        expect(shown()).toBeNull();
        expect(lit()).toBe(1);
        press(plot(), "Escape");
        expect(lit()).toBe(-1);
    });
});

describe("整张图只有一处出处", () => {
    const lines = (quote: string): Block => ({
        type: "lines",
        omitted: 0,
        title: "随难度变化",
        x_label: "",
        x_scale: "category",
        y_label: "准确率",
        note: "",
        cite: row(quote, "", { said: [] }),
        series: [
            {
                name: "投票",
                highlight: false,
                points: [
                    { x: "易", y: 84 },
                    { x: "难", y: 31.6 },
                    { x: "未报告", y: 47.5 },
                ],
            },
        ],
    });
    const at = async (steps: number) => {
        const plot = document.querySelector<HTMLElement>(".bk-plot")!;
        plot.focus();
        for (let i = 0; i < steps; i++) press(plot, "ArrowRight");
        press(plot, " ");
        await wait(0);
    };

    it("引文里印着这一点的数时，照样指得出是哪一格", async () => {
        await draw(lines(VOTING));
        await at(2);
        expect(marked()).toMatchObject({
            rows: ["Majority voting"],
            cells: ["31.6"],
        });
        expect(foot()).toBe(s.tableOn("表", "6", 9));
    });

    it("引文里没有这个数时不弹", async () => {
        await draw(lines(VOTING));
        await at(3);
        expect(shown()).toBeNull();
    });
});

describe("停在一个数上", () => {
    const hover = async (number: Element) => {
        point(number, "enter");
        point(number, "move");
        await wait(400);
    };

    it("几个大数字只在末尾标一处出处时，停在哪个上就标哪一格", async () => {
        await draw({
            type: "stats",
            omitted: 0,
            title: "",
            items: [row(GREEDY, "21.9"), row(VOTING, "31.6")].map((cite) => ({
                value: cite.said[0].written,
                unit: "%",
                label: "难题",
                note: "",
                cite,
            })),
        });
        expect(document.querySelectorAll(".bk-cite")).toHaveLength(1);
        await hover(document.querySelectorAll(".bk-stat span span")[1]);
        expect(marked().cells).toEqual(["31.6"]);
    });

    it("对照表里的数也一样", async () => {
        await draw({
            type: "table",
            omitted: 0,
            title: "",
            note: "",
            columns: [{ label: "难题", align: "right", paper: "" }],
            rows: [row(GREEDY, "21.9"), row(VOTING, "31.6")].map((cite, i) => ({
                label: `第${i + 1}种`,
                highlight: false,
                cells: [{ text: cite.said[0].written, mark: "", cite }],
            })),
        });
        await hover(document.querySelectorAll("tbody td span span")[0]);
        expect(marked().cells).toEqual(["21.9"]);
    });
});
