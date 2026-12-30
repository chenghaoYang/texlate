// @vitest-environment jsdom
// 榜单页里搜论文：先列自己库里的，再列 alphaXiv 上的，搜不到时说清楚是哪边没有。
import { afterEach, describe, expect, it, vi } from "vitest";
import { query } from "../explore/charts/chart";
import { termsOf } from "../explore/charts/Results";
import { route } from "../router";
import { openCharts, type Backend } from "./_chartskit";
import { $$, choose, press, text, type } from "./_dom";
import { card } from "./_papers";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));
afterEach(() => vi.restoreAllMocks());

const box = ".ui-search input";
const main = () => text($$("main")[0]);
/** 分栏标题和各栏里的论文 */
const found = () =>
    $$(".charts-found").map((part) => [
        text(part.querySelector("h2")),
        ...[...part.querySelectorAll(".paper-lockup-open")].map(text),
    ]);

/** 打开榜单并搜一个词，等到不再有占位条为止 */
async function search(words: string, backend: Backend = {}) {
    const opened = await openCharts(backend);
    await type(box, words);
    await vi.waitFor(() => expect($$(".charts-waiting")).toHaveLength(0));
    return opened;
}

describe("拿什么去搜", () => {
    it.each([
        ["GRPO", "GRPO"],
        ["  Attention is all you need ", "Attention is all you need"],
        ["用GRPO训练VLM", "GRPO VLM"],
        ["2501.12948", "2501.12948"],
        ["强化学习", ""],
        ["R", ""],
        ["2024", ""],
        ["Qwen3，很快", "Qwen3"],
    ])("输入“%s”时是“%s”", (typed, terms) => {
        expect(termsOf(typed).replace(/\s+/g, " ")).toBe(terms);
    });
});

describe("搜论文", () => {
    it("自己库里的在前，同一篇不再列第二次", async () => {
        await search("GRPO", {
            tasks: {
                own: { title: "GRPO in Practice", arxiv_id: "2501.00001v2" },
                other: { title: "Attention" },
            },
            search: () => [
                card("arxiv:2501.00001", { arxiv_id: "2501.00001" }),
                card("arxiv:2502.00002", {
                    arxiv_id: "2502.00002",
                    title: "Beyond GRPO",
                }),
            ],
        });
        expect(found()).toEqual([
            ["在你的论文库里", "GRPO in Practice"],
            ["alphaXiv上的论文", "Beyond GRPO"],
        ]);
    });

    it("库里的太多时先列四篇，其余去论文库看", async () => {
        const tasks = Object.fromEntries(
            [1, 2, 3, 4, 5].map((n) => [`t${n}`, { title: `GRPO ${n}` }]),
        );
        await search("GRPO", { tasks, search: () => [] });
        expect(found()[0]).toHaveLength(5);
        expect(main()).toContain("alphaXiv上没有别的论文对得上。");
        await choose("查看全部");
        expect(route()).toMatchObject({ page: "tasks", query: "GRPO" });
    });

    it("哪边都没有时说清楚；只有中文时提醒别处要用英文搜", async () => {
        const { search: asked } = await search("zxqvw");
        expect(text($$(".ui-empty")[0])).toBe(
            "没有找到“zxqvw”论文库和alphaXiv上都没有，换几个英文词试试。",
        );
        asked.mockClear();
        await type(box, "量子纠缠");
        await vi.waitFor(() =>
            expect(text($$(".ui-empty")[0])).toBe(
                "论文库里没有“量子纠缠”论文库以外的论文要用英文搜。",
            ),
        );
        expect(asked).not.toHaveBeenCalled();
    });

    it("没有连上时库里的照样列出，再试一次就有别处的", async () => {
        let down = true;
        await search("GRPO", {
            tasks: { own: { title: "GRPO in Practice" } },
            search: () => {
                if (down) throw new Error("502");
                return [card("别处的一篇", { title: "Beyond GRPO" })];
            },
        });
        expect(found()).toEqual([["在你的论文库里", "GRPO in Practice"]]);
        expect(text($$(".charts-note")[0])).toContain("alphaXiv没有答复");
        down = false;
        await choose("再试一次");
        await vi.waitFor(() => expect(found()).toHaveLength(2));
    });

    it("⌘F 到搜索框，Esc 先清空，再按一次回到榜单", async () => {
        await openCharts({
            chart: ({ page }) => ({ papers: page > 1 ? [] : [card("甲")] }),
        });
        press("f", { metaKey: true });
        const input = $$<HTMLInputElement>(box)[0];
        expect(document.activeElement).toBe(input);
        await type(box, "GRPO");
        expect($$(".charts-bar")).toHaveLength(0);
        press("Escape");
        expect(query()).toBe("");
        expect($$(".charts-bar")).toHaveLength(1);
        press("Escape");
        expect(document.activeElement).toBe($$(".paper-lockup-open")[0]);
    });
});
