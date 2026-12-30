// @vitest-environment jsdom
// 榜单的数据：接着往后取、换榜时眼前留什么、只看有关的找到哪里为止、刷新后还记得选的榜。
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Chart, PaperCard, Reason } from "../api/client";
import { card } from "./_papers";
import { flush } from "./_taskkit";

const reason: Reason = {
    kind: "cocited",
    text: "引用了你库里的一篇",
    papers: [],
    quote: "",
};
const page = (n: number, papers: PaperCard[]): Chart => ({
    page: n,
    papers,
    library: {},
    themes: [],
    hues: {},
    at: Date.now() / 1000,
    trouble: null,
});
const cards = (...keys: string[]) => keys.map((key) => card(key));

/** 重新加载一遍模块，等于刷新了页面；server 按页码答复，抛错就是没有连上 */
async function load(
    server: (n: number, want: { sort: string; span: string }) => PaperCard[],
) {
    vi.resetModules();
    const { api } = await import("../api/client");
    const chart = await import("../explore/charts/chart");
    const asked = vi
        .spyOn(api, "chart")
        .mockImplementation(
            (want) =>
                new Promise((done) =>
                    done(page(want.page, server(want.page, want))),
                ),
        );
    const keys = () => chart.shown()?.papers.map(({ key }) => key);
    return { ...chart, asked, keys };
}

beforeEach(() => {
    vi.useRealTimers();
    sessionStorage.clear();
});

describe("往后取", () => {
    it("后一页又出现前面的论文时只留头一次；整页都看过不算到头，答复是空的才算", async () => {
        const pages = [cards("甲", "乙"), cards("乙", "丙"), cards("丙"), []];
        const chart = await load((n) => pages[n - 1]);
        chart.open();
        await flush();
        chart.more();
        await flush();
        expect(chart.keys()).toEqual(["甲", "乙", "丙"]);
        expect(chart.ranks().get("丙")).toBe(3);
        chart.more();
        await flush();
        expect(chart.keys()).toEqual(["甲", "乙", "丙"]);
        expect(chart.wantsMore()).toBe(true);
        chart.more();
        await flush();
        expect(chart.current().listing?.end).toBe(true);
        chart.more();
        expect(chart.asked).toHaveBeenCalledTimes(4);
    });

    it("往后要、给的还是最后一页时也算到头，不会一直问下去", async () => {
        const chart = await load(() => cards("甲"));
        chart.asked.mockImplementation((want) =>
            Promise.resolve(page(Math.min(want.page, 2), cards("甲"))),
        );
        chart.open();
        await flush();
        while (chart.wantsMore()) {
            chart.more();
            await flush();
        }
        expect(chart.asked).toHaveBeenCalledTimes(3);
        expect(chart.current().listing?.end).toBe(true);
    });

    it("后面的没取到时前面的还在，可以再试", async () => {
        let down = true;
        const chart = await load((n) => {
            if (n > 1 && down) throw new Error("502");
            return cards(`第${n}页`);
        });
        chart.open();
        await flush();
        chart.more();
        await flush();
        expect(chart.current().failed).toBe("next");
        expect(chart.wantsMore()).toBe(false);
        expect(chart.keys()).toEqual(["第1页"]);
        down = false;
        chart.more();
        await flush();
        expect(chart.keys()).toEqual(["第1页", "第2页"]);
    });
});

describe("换榜", () => {
    it("原来那张留在眼前，新的到了才换下", async () => {
        const chart = await load((_, { sort }) => cards(sort));
        chart.open();
        await flush();
        chart.choose({ sort: "Likes" });
        chart.open();
        expect(chart.keys()).toEqual(["Hot"]);
        expect(chart.turning()).toBe(true);
        await flush();
        expect(chart.keys()).toEqual(["Likes"]);
        expect(chart.turning()).toBe(false);
    });

    it("新的一张没取到时，不拿原来那张充数", async () => {
        const chart = await load((_, { sort }) => {
            if (sort === "Likes") throw new Error("502");
            return cards(sort);
        });
        chart.open();
        await flush();
        chart.choose({ sort: "Likes" });
        chart.open();
        await flush();
        expect(chart.keys()).toBeUndefined();
        expect(chart.current().failed).toBe("first");
    });

    it("新近的不带着在别处选的时间范围去取", async () => {
        const chart = await load(() => cards("甲"));
        chart.choose({ sort: "Recent" });
        chart.open();
        await flush();
        expect(chart.choice().span).toBe("7 Days");
        expect(chart.asked.mock.calls[0][0].span).toBe("All time");
    });

    it("十分钟内看过的不重新取，方向的先后和新近的时间范围都不算换榜", async () => {
        const chart = await load(() => cards("甲"));
        const visit = async (change: Parameters<typeof chart.choose>[0]) => {
            chart.choose(change);
            chart.open();
            await flush();
            return chart.asked.mock.calls.length;
        };
        expect(await visit({ topics: ["agents", "cs.CL"] })).toBe(1);
        expect(await visit({ topics: ["cs.CL", "agents"] })).toBe(1);
        expect(await visit({ sort: "Recent" })).toBe(2);
        expect(await visit({ span: "30 Days" })).toBe(2);
        vi.spyOn(Date, "now").mockReturnValue(Date.now() + 11 * 60_000);
        expect(await visit({})).toBe(3);
    });

    it("翻到后面以后，隔再久也不换掉眼前这张；自己要重新取时才从头看起", async () => {
        const chart = await load((n) => cards(`第${n}页`));
        chart.open();
        await flush();
        chart.more();
        await flush();
        chart.place.top = 5000;
        vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60 * 60_000);
        chart.open();
        await flush();
        expect(chart.keys()).toEqual(["第1页", "第2页"]);
        chart.reload();
        await flush();
        expect(chart.keys()).toEqual(["第1页"]);
        expect(chart.place.top).toBe(0);
    });

    it("从头看起；从别处点一个方向来，搜的词也清掉", async () => {
        const chart = await load(() => cards("甲"));
        chart.place.top = 900;
        chart.setQuery("GRPO");
        chart.toggleTopic("agents");
        chart.showTopic("cs.CL");
        expect(chart.choice().topics).toEqual(["cs.CL"]);
        expect(chart.query()).toBe("");
        expect(chart.place.top).toBe(0);
        expect(window.location.hash).toBe("#/charts");
    });
});

describe("只看有关的", () => {
    it("一次最多往后找四页，点了接着找才再找四页", async () => {
        const chart = await load((n) => cards(`第${n}页`));
        chart.setOnlyMine(true);
        chart.open();
        await flush();
        const walk = async () => {
            while (chart.wantsMore()) {
                chart.more();
                await flush();
            }
            return chart.current().listing?.page;
        };
        expect(await walk()).toBe(4);
        chart.seek();
        await flush();
        expect(await walk()).toBe(8);
    });

    it("库里能读的、说得出理由的才算有关，名次照旧", async () => {
        const chart = await load(() => [
            card("甲"),
            card("乙", { reasons: [reason] }),
        ]);
        chart.open();
        await flush();
        expect(chart.related().map(({ key }) => key)).toEqual(["乙"]);
        expect(chart.ranks().get("乙")).toBe(2);
    });
});

describe("刷新页面", () => {
    it("选的排法、时间、方向和只看有关的都还在", async () => {
        const before = await load(() => []);
        before.choose({ sort: "Likes", span: "30 Days", topics: ["agents"] });
        before.setOnlyMine(true);
        await flush();
        const after = await load(() => []);
        expect(after.choice()).toEqual({
            sort: "Likes",
            span: "30 Days",
            topics: ["agents"],
        });
        expect(after.onlyMine()).toBe(true);
    });

    it.each([
        ["不是 JSON", "{"],
        ["别的内容", '{"sort":"Best","span":7,"topics":"agents"}'],
        ["空的", "null"],
    ])("存的内容用不了（%s）时从热门看起", async (_, text) => {
        sessionStorage.setItem("texlate.chart", text);
        const chart = await load(() => []);
        expect(chart.choice()).toEqual({
            sort: "Hot",
            span: "7 Days",
            topics: [],
        });
        expect(chart.onlyMine()).toBe(false);
    });
});
