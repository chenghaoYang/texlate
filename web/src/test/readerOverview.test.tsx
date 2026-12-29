// @vitest-environment jsdom
// alphaXiv 导读：查到了才有，正文、要点和相关论文一起排。

import { createRoot, createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    discoverOverview: vi.fn(),
    renderMath: vi.fn(),
}));
vi.mock("../api/client", async (original) =>
    (await import("./_taskkit")).clientModuleMock(original, mocks),
);
vi.mock("../reader/logic/markdown", () => ({
    loadMdLibs: async () => ({
        mdToHtml: (md: string) => md.replace(/## (.+)/g, "<h2>$1</h2>"),
        renderMath: mocks.renderMath,
    }),
}));

import type { AxOverview } from "../api/client";
import Overview from "../reader/chrome/Overview";
import { ov } from "../reader/chrome/overviewStrings";
import { createOverview } from "../reader/state/overview";
import { $$, text } from "./_dom";
import { flush } from "./_taskkit";
import { mountToBody } from "./helpers";

const FOUND = {
    available: true,
    lang: "zh",
    alphaxiv_url: "https://www.alphaxiv.org/abs/1706.03762",
    title: "测试标题",
    summary: {
        summary: "导语一段",
        feedDescription: "一句话介绍",
        originalProblem: ["问题一", "问题二"],
        solution: [],
        keyInsights: ["发现一"],
        results: ["结果一"],
    },
    overview: "## 第一节\n正文\n## 第二节\n正文",
    citations: [
        { title: "论文 A", justification: "有关", alphaxivLink: "https://a/1" },
        { title: "论文 B" },
    ],
} as unknown as AxOverview;

async function show(overview: AxOverview) {
    mountToBody(() => (
        <Overview
            overview={overview}
            arxivId="1706.03762"
            open
            onClose={vi.fn()}
        />
    ));
    await flush();
    await flush();
}

describe("导读的内容", () => {
    it("题目、导语、几类要点、目录、正文和相关论文都在；空的一类不出现", async () => {
        await show(FOUND);
        expect(text($$(".rd-overview h1")[0])).toBe("测试标题");
        expect($$(".rd-overview-lead").map(text)).toEqual([
            "一句话介绍",
            "导语一段",
        ]);
        expect($$(".rd-overview-parts h2").map(text)).toEqual([
            ov.originalProblem,
            ov.keyInsights,
            ov.results,
        ]);
        expect($$(".rd-overview nav button").map(text)).toEqual([
            "第一节",
            "第二节",
        ]);
        // 有链接的点得开，没有的只是名字
        expect(
            $$<HTMLAnchorElement>(".rd-overview footer a").map((a) => a.href),
        ).toEqual(["https://a/1"]);
        expect(text($$(".rd-overview footer b")[0])).toBe("论文 B");
    });

    it("没有正文时，要点照样排，里面的公式也排", async () => {
        await show({ ...FOUND, overview: undefined });
        expect($$(".rd-overview-parts section")).toHaveLength(3);
        expect($$(".rd-overview nav")).toHaveLength(0);
        expect(mocks.renderMath).toHaveBeenCalledWith($$(".rd-overview")[0]);
    });
});

describe("有没有人写过", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    const ask = async (id?: string) => {
        const [arxivId, setId] = createSignal(id);
        const found = createRoot(() => createOverview(arxivId));
        await vi.advanceTimersByTimeAsync(5000);
        return { found, setId };
    };

    it("查到了才有；换一篇时先收起来", async () => {
        mocks.discoverOverview.mockReset().mockResolvedValue(FOUND);
        const { found, setId } = await ask("1706.03762");
        expect(found()).toBe(FOUND);
        setId("2501.00001");
        expect(found()).toBeUndefined();
    });

    it("没写过、查不到、没有编号，都当作没有", async () => {
        mocks.discoverOverview.mockReset().mockResolvedValue({
            available: false,
        });
        expect((await ask("1")).found()).toBeUndefined();
        mocks.discoverOverview.mockRejectedValue(new Error("upstream"));
        expect((await ask("2")).found()).toBeUndefined();
        mocks.discoverOverview.mockClear();
        expect((await ask()).found()).toBeUndefined();
        expect(mocks.discoverOverview).not.toHaveBeenCalled();
    });
});
