// @vitest-environment jsdom
// 列表与搜索：只用键盘和读屏的人走这里，焦点要一直落在选中的那一样上。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Paper } from "../explore/atlas/chart";
import { atlasOf } from "./_atlas";
import {
    openDesk,
    pass,
    press,
    pretendScreen,
    type DeskKit,
} from "./_atlasDesk";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

beforeEach(() => pretendScreen());
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

const all = (css: string) => [...document.querySelectorAll<HTMLElement>(css)];
const field = () =>
    document.querySelector<HTMLInputElement>(".atlas-finder input")!;
const row = (paper: Paper) => all(`[data-index="${paper.index}"]`)[0];
/** 列表里从上到下的论文 */
const order = ({ chart }: DeskKit) =>
    all("[data-index]").map((el) => chart.papers[Number(el.dataset.index)]);
const found = () =>
    all(".atlas-found [role=option] b").map((el) =>
        el.textContent.replaceAll("\u200b", ""),
    );

/** 从搜索框里打进去 */
async function type(words: string) {
    await press("/");
    field().value = words;
    field().dispatchEvent(new InputEvent("input", { bubbles: true }));
    await pass();
}

describe("列表", () => {
    it("搜到一篇按 ↩，焦点到那一行；方向键接着往下走，Esc 放开它", async () => {
        const desk = await openDesk(atlasOf(57));
        await press("L");
        const paper = order(desk)[4];
        await type(paper.title);
        await press("Enter");
        expect(document.activeElement).toBe(row(paper));
        expect(row(paper).getAttribute("aria-selected")).toBe("true");
        await press("ArrowDown");
        const next = row(order(desk)[5]);
        expect(document.activeElement).toBe(next);
        expect(next.getAttribute("aria-selected")).toBe("true");
        await press("Escape");
        expect(all("[aria-selected=true]")).toEqual([]);
        expect(document.querySelector(".atlas-outline")).toBeTruthy();
    });

    it("搜到一个方向按 ↩，焦点到它的标题；↓ 走到它的第一篇", async () => {
        const desk = await openDesk(atlasOf(57));
        await press("L");
        const isle = desk.chart.isles[2];
        await type(isle.name);
        await press("Enter");
        const head = document.activeElement!;
        expect(head.textContent).toContain(isle.name);
        expect(head.getAttribute("aria-pressed")).toBe("true");
        await press("ArrowDown");
        expect(document.activeElement).toBe(row(isle.papers[0]));
    });

    it("按 L 换过去、换回来，焦点跟着走；本来在别处的不抢", async () => {
        const desk = await openDesk(atlasOf(18));
        desk.map.focus();
        await press("ArrowRight");
        await press("L");
        expect(document.activeElement?.ariaSelected).toBe("true");
        await press("L");
        expect(document.activeElement?.className).toBe("atlas-map");
        const more = all('[aria-label="更多"]')[0];
        more.focus();
        await press("L");
        expect(document.activeElement).toBe(more);
    });

    it("作者再多，年份也单独占一格，不会被截掉", async () => {
        const desk = await openDesk(atlasOf(57));
        await press("L");
        for (const paper of order(desk)) {
            const [names, year] = row(paper).querySelectorAll("small");
            expect(year.textContent).toBe(paper.card.published.slice(0, 4));
            expect(names.textContent).toContain(paper.card.authors[0]);
            expect(names.textContent).not.toContain(year.textContent);
        }
    });

    it("什么都没找到时照实说", async () => {
        await openDesk(atlasOf(18));
        await press("L");
        await type("没有这样的论文");
        expect(all("[data-index]")).toEqual([]);
        expect(all(".atlas-outline")[0].textContent).toContain(
            "没有符合条件的论文",
        );
    });
});

describe("搜索", () => {
    it("题目、作者、图上写的短名和方向都搜得到", async () => {
        const { chart } = await openDesk(atlasOf(57));
        const paper = chart.papers.find(
            ({ short, title }) => !title.includes(short),
        )!;
        for (const words of [paper.title, paper.short, paper.card.authors[0]]) {
            await type(words);
            expect(found(), words).toContain(paper.title);
        }
        await type(chart.isles[1].name);
        expect(found()[0]).toBe(chart.isles[1].name);
    });

    it("搜到的方向再多也留着论文的位置；名字里就有这个词的排在前面", async () => {
        const desk = await openDesk(atlasOf(300));
        await type("模型");
        const rows = found();
        const isles = desk.chart.isles.map(({ name }) => name);
        const here = rows.filter((name) => isles.includes(name));
        const papers = rows.filter((name) => !isles.includes(name));
        expect(here).toHaveLength(3);
        expect(papers).toHaveLength(5);
        const said = (names: string[]) =>
            names.map((it) => it.includes("模型"));
        for (const list of [here, papers])
            expect(said(list)).toEqual(said(list).sort().reverse());
        expect(here[0]).toContain("模型");
    });

    it("上下键走到的那篇在图上点亮，Esc 先清掉要找的，再回到地图", async () => {
        const desk = await openDesk(atlasOf(57));
        const lit = () => all(".atlas-tag.is-paper-on:not([data-gone])");
        await type(desk.chart.papers[0].card.authors[0]);
        await press("ArrowDown");
        expect(all(".atlas-found [aria-selected=true]")).toHaveLength(1);
        await pass(600);
        expect(lit()).toHaveLength(1);
        await press("Escape");
        expect(field().value).toBe("");
        expect(document.activeElement).toBe(field());
        await pass(600);
        expect(lit()).toEqual([]);
        await press("Escape");
        expect(document.activeElement).toBe(desk.map);
    });

    it("输入法组字时的回车不算选中", async () => {
        const desk = await openDesk(atlasOf(57));
        await type(desk.chart.papers[0].title);
        await press("Enter", { isComposing: true });
        expect(document.querySelector(".atlas-panel")).toBeNull();
        expect(document.activeElement).toBe(field());
        await press("Enter");
        expect(document.querySelector(".atlas-panel h2")!.textContent).toBe(
            desk.chart.papers[0].title,
        );
    });
});
