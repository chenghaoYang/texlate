// @vitest-environment jsdom
// 图表共用的操作：用键盘走到一项，读数写出它；点它或按回车，把它交给所在页面。
// 横条突出哪一根、折线按哪条线走，也在这里。
import { afterEach, expect, it, vi } from "vitest";
import type {
    BarsBlock,
    Block,
    Cite,
    LinesBlock,
    ScatterBlock,
} from "../api/client";
import BlockView, { type BlockContext } from "../blocks/BlockView";
import { s } from "../blocks/strings";
import { closePeek, peek } from "../explore/papers";
import { card } from "./_papers";
import { flush } from "./_taskkit";
import { mountToBody, unmountLast } from "./helpers";

const bar = (label: string, value: number, highlight = false) => ({
    label,
    value,
    group: "",
    highlight,
    cite: null,
});
const bars: BarsBlock = {
    type: "bars",
    omitted: 0,
    title: "通过率",
    unit: "%",
    better: "higher",
    note: "",
    items: [bar("甲", 40), bar("乙", 62.5, true)],
};
const draw = async (
    block: Block,
    onPick?: BlockContext["onPick"],
    papers: BlockContext["papers"] = {},
    width = 680,
) => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(
        width,
    );
    mountToBody(() => <BlockView block={block} context={{ papers, onPick }} />);
    await flush();
    return document.querySelector<HTMLElement>(".bk-plot")!;
};
const press = (el: Element, key: string) =>
    el.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    closePeek();
});

it("没指着任何一项时，点图不当作在问哪一项", async () => {
    const onPick = vi.fn();
    const plot = await draw(bars, onPick);
    plot.click();
    expect(onPick).not.toHaveBeenCalled();
});

it("走到一项再按回车或点击，把图名、这一项和数值交给所在页面", async () => {
    const onPick = vi.fn();
    const plot = await draw(bars, onPick);
    plot.focus();
    press(plot, "ArrowDown");
    press(plot, "ArrowDown");
    press(plot, "Enter");
    const item = { title: "通过率", name: "乙", value: "62.5%" };
    expect(onPick).toHaveBeenLastCalledWith(item);
    plot.click();
    expect(onPick).toHaveBeenCalledTimes(2);
});

it("读数会念出来，没指着时那句说明不念", async () => {
    const plot = await draw(bars);
    const live = document.querySelector("[aria-live]")!;
    expect(live.textContent).toBe("");
    expect(document.querySelector(".bk-read")!.textContent).not.toBe("");
    plot.focus();
    press(plot, "End");
    expect(live.textContent).toContain("62.5% 乙");
});

it("滚得很快时，一次报来几条里只要有一条看得见，图就显示出来", async () => {
    let report!: IntersectionObserverCallback;
    vi.stubGlobal(
        "IntersectionObserver",
        class {
            constructor(callback: IntersectionObserverCallback) {
                report = callback;
            }
            observe() {}
            disconnect() {}
        },
    );
    await draw(bars);
    const chart = document.querySelector<HTMLElement>(".bk-chart")!;
    expect(chart.dataset.phase).toBe("wait");
    const seen = (...all: boolean[]) =>
        all.map(
            (isIntersecting) =>
                ({ isIntersecting }) as IntersectionObserverEntry,
        );
    report(seen(false), {} as IntersectionObserver);
    expect(chart.dataset.phase).toBe("wait");
    report(seen(false, true), {} as IntersectionObserver);
    expect(chart.dataset.phase).toBe("enter");
});

const scatter: ScatterBlock = {
    type: "scatter",
    omitted: 0,
    title: "代价与效果",
    x_label: "延迟",
    y_label: "准确率",
    x_scale: "linear",
    note: "",
    points: ["arxiv:1", ""].map((paper, i) => ({
        label: paper ? "有论文" : "没论文",
        x: i + 1,
        y: 60 + i,
        size: 1,
        paper,
        highlight: false,
        cite: null,
    })),
};

it("散点图上按回车和点击一样：有论文的点打开论文，没有的拿它来问", async () => {
    const onPick = vi.fn();
    const plot = await draw(scatter, onPick, { "arxiv:1": card("arxiv:1") });
    plot.focus();
    press(plot, "ArrowRight");
    press(plot, "Enter");
    expect(peek()?.paper.key).toBe("arxiv:1");
    expect(onPick).not.toHaveBeenCalled();
    press(plot, "ArrowRight");
    press(plot, "Enter");
    expect(onPick).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ title: "代价与效果", value: "没论文" }),
    );
    // 问完仍停在这一点上
    expect(document.querySelector(".bk-reading")!.textContent).toContain(
        "没论文",
    );
});

const leads = () =>
    Array.from(
        document.querySelectorAll(".bk-bar.lead .bk-bar-name"),
        (name) => name.textContent,
    );

it("只在一组里标了突出的那根时，别的组跟着突出同名的，不另挑最好的", async () => {
    const grouped = (group: string, items: BarsBlock["items"]) =>
        items.map((item) => ({ ...item, group }));
    await draw({
        ...bars,
        items: [
            ...grouped("一", [bar("甲", 40), bar("乙", 62.5, true)]),
            ...grouped("二", [bar("甲", 70), bar("乙", 60)]),
            ...grouped("三", [bar("甲", 30), bar("丙", 90)]),
        ],
    });
    expect(leads()).toEqual(["乙", "乙"]);
});

it("全都没标时突出每组最好的一根", async () => {
    await draw({
        ...bars,
        better: "lower",
        items: [bar("甲", 40), bar("乙", 9)],
    });
    expect(leads()).toEqual(["乙"]);
});

it("整个标签就是一个题名时不写书名号，说明里提到题名的照写", async () => {
    await draw({
        ...bars,
        items: [bar("《自训练》", 40), bar("按《自训练》改", 9)],
    });
    const names = [...document.querySelectorAll(".bk-bar-name")];
    expect(names.map((name) => name.textContent)).toEqual([
        "自训练",
        "按《自训练》改",
    ]);
});

const line = (name: string, ys: number[], highlight = false) => ({
    name,
    highlight,
    points: ys.map((y, i) => ({ x: i + 1, y })),
});
const lines: LinesBlock = {
    type: "lines",
    omitted: 0,
    title: "准确率",
    x_label: "样本数",
    y_label: "准确率 %",
    x_scale: "linear",
    note: "",
    cite: null,
    series: [line("甲", [10, 20, 30], true), line("乙", [12, 15, 18])],
};

/** 切到数据表，读出各行；标签前面只管折行的零宽空格不算 */
const table = async () => {
    document.querySelector<HTMLButtonElement>(".bk-swap")!.click();
    await flush();
    return [...document.querySelectorAll(".bk-data tr")].map((row) =>
        Array.from(row.children, (cell) =>
            cell.textContent.replaceAll("\u200b", ""),
        ),
    );
};

/** 每根柱子一处出处 */
const backed = (...cites: Partial<Cite>[]): BarsBlock => ({
    ...bars,
    items: cites.map((over, i) => ({
        ...bars.items[0],
        label: ["甲", "乙", "丙"][i],
        cite: {
            paper: "arxiv:1",
            page: 3,
            quote: "",
            found: true,
            numbers: true,
            said: [],
            ...over,
        },
    })),
});
const LOST = { found: false, page: null };

it("窄处名字和出处会把条挤没时写到条的上面，够宽时仍在条的两边", async () => {
    const papers = Object.fromEntries(
        ["arxiv:1", "arxiv:2"].map((key, i) => [
            key,
            card(key, { short: `Cost-Aware Pretraining ${i}` }),
        ]),
    );
    const block = backed({}, { paper: "arxiv:2" });
    const beside = () =>
        document.querySelectorAll(".bk-bar-track .bk-cite").length;
    await draw(block, undefined, papers, 340);
    expect(document.querySelectorAll(".bk-bar .bk-cite")).toHaveLength(2);
    expect(beside()).toBe(0);
    unmountLast();
    await draw(block, undefined, papers, 1000);
    expect(beside()).toBe(2);
});

it("各行出处不同时，数据表里另有一列写着出自哪里，对不上的写明怎样对不上", async () => {
    const unit = { text: "41 倍", written: "41%", why: "unit" as const };
    await draw(backed({}, { page: 9, numbers: false, said: [unit] }, LOST));
    expect((await table()).map((row) => row.at(-1))).toEqual([
        s.source,
        "p.3",
        `p.9 ${s.why.unit("41%", "")}`,
        s.missing,
    ]);
});

it("对不上引文的数和没找到出处的数用两种记号，图下说明各是什么意思", async () => {
    await draw(backed({}, { numbers: false }, LOST));
    const marks = [...document.querySelectorAll(".bk-bar b")].map((bar) => [
        !!bar.querySelector(".bk-mismatch"),
        !!bar.querySelector(".bk-missing"),
    ]);
    expect(marks).toEqual([
        [false, false],
        [true, false],
        [false, true],
    ]);
    const key = [...document.querySelectorAll(".bk-key span")];
    expect(key.map((each) => each.textContent)).toEqual([
        `${s.marks.mismatch} ${s.mismatch}`,
        `${s.marks.missing} ${s.missing}`,
    ]);
});

it("同一处给了两个值，数据表里两行都在", async () => {
    const twice = { ...line("甲", [10, 20]) };
    twice.points.splice(1, 0, { x: 1, y: 15 });
    await draw({ ...lines, series: [twice, line("乙", [12, 18])] });
    expect(await table()).toEqual([
        ["样本数", "甲", "乙"],
        ["1", "10", "12"],
        ["1", "15", "—"],
        ["2", "20", "18"],
    ]);
});

it("折线图左右键沿一条线走，上下键换到别的线", async () => {
    const plot = await draw(lines);
    const reading = () => document.querySelector(".bk-reading")!.textContent;
    plot.focus();
    press(plot, "ArrowRight");
    expect(reading()).toContain("10% 甲 · 1 样本数");
    press(plot, "ArrowUp");
    expect(reading()).toContain("12% 乙 · 1 样本数");
    press(plot, "End");
    expect(reading()).toContain("18% 乙 · 3 样本数");
    press(plot, "ArrowUp");
    expect(reading()).toContain("30% 甲 · 3 样本数");
    press(plot, "ArrowRight");
    expect(reading()).toContain("30% 甲 · 3 样本数");
});
