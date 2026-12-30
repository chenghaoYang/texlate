// @vitest-environment jsdom
// 榜单页：名次与理由、选哪张榜、选方向，以及取不到和没有内容时怎么说。
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, type PaperCard, type Reason } from "../api/client";
import { choice, choose, more } from "../explore/charts/chart";
import { isSaved } from "../explore/papers";
import { numbered, openCharts, showCharts, topic } from "./_chartskit";
import { $$, choose as pick, press, text, type } from "./_dom";
import { card } from "./_papers";
import { flush } from "./_taskkit";
import { unmountLast } from "./helpers";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));
afterEach(() => vi.restoreAllMocks());

const entries = () => $$(".charts-entry").map(titleOf);
const titleOf = (el: Element) => text(el.querySelector(".paper-lockup-open"));
const ranks = () => $$(".paper-rank").map(text);
const note = () => text($$(".ui-page-title h1 + p")[0]);
const empty = () => text($$(".ui-empty")[0]);
const reason = (words: string): Reason => ({
    kind: "cocited",
    text: words,
    papers: [],
    quote: "",
});
/** 一页只有一篇 */
const one = (page: number) => [card(`第${page}页`)];
/** 十篇里第二、第五篇和自己有关 */
const mixed = (): PaperCard[] =>
    numbered(10).map((paper, i) =>
        i === 1 || i === 4
            ? { ...paper, reasons: [reason("引用了《注意力》")] }
            : paper,
    );

describe("一张榜", () => {
    it("前三名用大封面，后面的接着排名次；新近的没有名次", async () => {
        await openCharts({
            chart: ({ page }) => ({ papers: page > 1 ? [] : numbered(5) }),
        });
        expect($$(".charts-top .charts-entry")).toHaveLength(3);
        expect($$(".charts-rows .charts-entry")).toHaveLength(2);
        expect(ranks()).toEqual(["1", "2", "3", "4", "5"]);
        await pick("新近");
        expect(entries()).toHaveLength(5);
        expect(ranks()).toEqual([]);
        expect($$(".ui-pick").map(text)).not.toContain("近7天");
    });

    it("页头说前几名里有几篇和自己有关，只看它们时名次照旧", async () => {
        await openCharts({
            chart: ({ page }) => ({ papers: page > 1 ? [] : mixed() }),
            tasks: { a: { title: "Attention" } },
        });
        expect(note()).toContain(
            "近7天最热的论文，前10名里有2篇和你在读的有关。",
        );
        expect(text($$(".charts-tie")[0])).toBe("引用了《注意力》");
        await pick("只看这2篇");
        expect(entries()).toEqual(["第2篇", "第5篇"]);
        expect(ranks()).toEqual(["2", "5"]);
        await pick("看全部");
        expect(entries()).toHaveLength(10);
    });

    it("去别处再回来，选的榜、只看哪些和滚到哪里都不变", async () => {
        await openCharts({
            chart: ({ page }) => ({ papers: page > 1 ? [] : mixed() }),
            tasks: { a: {} },
        });
        await pick("点赞多");
        await pick("只看这2篇");
        const main = $$("main")[0];
        main.scrollTop = 700;
        main.dispatchEvent(new Event("scroll"));
        unmountLast();
        showCharts();
        await flush();
        expect(choice().sort).toBe("Likes");
        expect(entries()).toEqual(["第2篇", "第5篇"]);
        expect($$("main")[0].scrollTop).toBe(700);
    });

    it("翻到后面以后去读一篇，隔再久回来也还在原来的位置", async () => {
        await openCharts({
            chart: ({ page }) => ({ papers: page > 3 ? [] : one(page) }),
        });
        more();
        await flush();
        const main = $$("main")[0];
        main.scrollTop = 5000;
        main.dispatchEvent(new Event("scroll"));
        unmountLast();
        vi.spyOn(Date, "now").mockReturnValue(Date.now() + 12 * 60_000);
        showCharts();
        await flush();
        await flush();
        expect(entries()).toEqual(["第1页", "第2页"]);
        expect($$("main")[0].scrollTop).toBe(5000);
    });

    it("菜单里的排法选中后也摆到外面来", async () => {
        await openCharts({ chart: () => ({ papers: numbered(1) }) });
        const sorts = () => $$(".segmented-item").map(text);
        expect(sorts()).toEqual(["热门", "新近", "点赞多"]);
        await pick("更多");
        await pick("按代码星标排");
        expect(sorts()).toEqual(["热门", "新近", "点赞多", "星标多"]);
        expect(choice().sort).toBe("GitHub");
    });

    it("库里的打开，正在译的看进度，其余的翻译或存下", async () => {
        const papers = ["2501.00001", "2501.00002", "2501.00003"].map((id) =>
            card(`arxiv:${id}`, { arxiv_id: id }),
        );
        await openCharts({
            chart: ({ page }) => ({ papers: page > 1 ? [] : papers }),
            tasks: {
                own: { arxiv_id: "2501.00001" },
                running: {
                    arxiv_id: "2501.00002",
                    status: "translating",
                    progress: 41.6,
                },
            },
        });
        const keys = $$(".charts-keys").map((row) =>
            [...row.children].map(text),
        );
        expect(keys).toEqual([["打开"], ["翻译中42%"], ["翻译", "稍后读"]]);
    });

    it("只在 alphaXiv 发布的给去原页的链接，不能翻译和保存", async () => {
        const paper = card("alphaxiv:some-post", { title: "一篇博客" });
        await openCharts({ chart: () => ({ papers: [paper] }) });
        const keys = $$(".charts-keys > *");
        expect(keys.map(text)).toEqual(["看原页"]);
        expect(keys[0].getAttribute("href")).toBe(
            "https://www.alphaxiv.org/abs/some-post",
        );
        $$(".paper-lockup-open")[0].focus();
        press("s");
        await flush();
        expect(isSaved(paper)).toBe(false);
    });
});

describe("取不到和没有内容时", () => {
    it("没有连上，也没有存过：说明原因，再试一次就回来", async () => {
        let down = true;
        await openCharts({
            chart: ({ page }) => {
                if (down) throw new Error("502");
                return { papers: page > 1 ? [] : numbered(4) };
            },
        });
        expect(empty()).toContain("也可能是alphaXiv没有答复");
        down = false;
        await pick("再试一次");
        expect(entries()).toHaveLength(4);
    });

    it("给的是早先存的一份时，写明是多久以前的", async () => {
        const at = Date.now() / 1000 - 40.5 * 60;
        await openCharts({ chart: () => ({ papers: numbered(3), at }) });
        expect(text($$(".charts-note")[0])).toContain(
            "没有取到新的，这是40分钟前的榜单。",
        );
        expect(entries()).toHaveLength(3);
    });

    it("重新取没取到：说眼前的是多久以前的，再试一次取的还是开头那页", async () => {
        const { server } = await openCharts({
            chart: ({ page }) => ({ papers: page > 1 ? [] : numbered(4) }),
        });
        server.now = {
            chart: () => {
                throw new Error("502");
            },
        };
        await pick("更多");
        await pick("重新取榜单");
        expect(text($$(".charts-note")[0])).toContain("没有取到新的");
        expect(text($$(".charts-foot")[0])).not.toContain("后面的");
        expect(entries()).toHaveLength(4);
        const asked = vi.mocked(api.chart);
        asked.mockClear();
        await pick("再试一次");
        expect(asked.mock.calls[0][0].page).toBe(1);
    });

    it("所选的方向没有上榜的：放宽时间，或看全部方向", async () => {
        await openCharts();
        expect(empty()).toContain("所选的方向最近还没有上榜的");
        await pick("看近30天");
        expect(choice().span).toBe("30 Days");
        await pick("看全部方向");
        expect(choice()).toMatchObject({ span: "30 Days", topics: [] });
    });

    it("新近的本来就不看时间，不叫人放宽", async () => {
        await openCharts();
        await pick("新近");
        expect(empty()).toContain("alphaXiv上还没有所选方向的论文");
        expect(empty()).not.toContain("近30天");
    });

    it("一篇有关的都没有：写明拿什么比的，可以接着找或看全部", async () => {
        await openCharts({
            chart: ({ page }) => ({
                papers: [card(`第${page}页`)],
                themes: ["长上下文", "推理加速"],
            }),
            tasks: { a: { title: "Titans", last_read_at: 1_700_000_100 } },
        });
        expect(note()).toContain("还没有和你在读的直接有关的");
        await pick("更多");
        await pick("只看和我有关的");
        await vi.waitFor(() => expect(empty()).not.toBe(""));
        expect(empty()).toContain("前4名里没有和你有关的");
        expect(empty()).toContain("「长上下文」「推理加速」");
        expect(empty()).toContain("最近读的是");
        await pick("接着往后找");
        await vi.waitFor(() => expect(empty()).toContain("前8名里"));
        await pick("看全部");
        expect(entries()).toHaveLength(8);
    });

    it("论文库是空的时不提有关没关，只说以后会标出来", async () => {
        await openCharts({ chart: () => ({ papers: numbered(3) }) });
        expect(note()).toContain("论文库里有了论文以后");
        expect(note()).not.toContain("只看");
    });
});

describe("选方向", () => {
    const topics = () => [
        {
            value: "cs",
            label: "Computer Science",
            subcategories: [topic("cs.CL", "Computation and Language")],
            custom_categories: [
                topic("agents", "Agents"),
                topic("vision-language-models", "Vision Language Models"),
            ],
        },
    ];
    const button = () => $$(".charts-bar .ui-pick").at(-1)!;
    const options = () => $$(".charts-topics [role=option]").map(text);
    const find = ".charts-find input";

    it("取不到目录时可以再试；按常用的叫法也搜得到，回车就换榜", async () => {
        let down = true;
        await openCharts(
            {
                topics: () => {
                    if (down) throw new Error("502");
                    return topics();
                },
            },
            [],
        );
        button().click();
        await flush();
        expect(text($$(".charts-topics")[0])).toContain("没有取到方向");
        down = false;
        await pick("再试一次");
        expect(options()[0]).toBe("全部方向");
        await type(find, "vlm");
        expect(options()).toEqual(["视觉语言模型"]);
        press("Enter");
        expect(choice().topics).toEqual(["vision-language-models"]);
        expect(text(button())).toBe("视觉语言模型");
        press("Enter");
        expect(choice().topics).toEqual([]);
        await type(find, "量子");
        expect(text($$(".charts-topics")[0])).toBe("没有这个方向");
    });

    it("可以多选；收藏的下次打开排在最前，刷新后也还在", async () => {
        await openCharts({ topics }, ["agents", "cs.CL"]);
        expect(text(button())).toMatch(/等2个方向$/);
        choose({ topics: [] });
        button().click();
        await flush();
        const heads = () => $$(".charts-topics h3").map(text);
        expect(heads()[0]).toBe("大家常看的");
        await type(find, "vlm");
        press("d", { metaKey: true });
        expect(
            JSON.parse(localStorage.getItem("texlate.followed-topics")!),
        ).toEqual(["vision-language-models"]);
        const panel = $$(".charts-picker")[0];
        const closed = Object.assign(new Event("toggle"), {
            newState: "closed",
        });
        panel.dispatchEvent(closed);
        await flush();
        button().click();
        await flush();
        expect(heads()[0]).toBe("收藏的方向");
        expect(options().slice(0, 2)).toEqual(["全部方向", "视觉语言模型"]);
    });
});
