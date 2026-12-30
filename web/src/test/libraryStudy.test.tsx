// @vitest-environment jsdom
// 从论文库发起精读：一篇直接打开，几篇在后台写。
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, type InsightBrief, type InsightState } from "../api/client";
import {
    $$,
    choose,
    lastToast,
    menu,
    openLibrary,
    press,
    rightClick,
} from "./_librarypage";
import { flush } from "./_taskkit";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));
afterEach(() => vi.restoreAllMocks());

const nothing: InsightState = {
    reading: null,
    previous: null,
    draft: null,
    thread: [],
    papers: {},
    source: "ready",
    ahead: 0,
    pace: null,
};
const brief = (status: InsightBrief["status"]): InsightBrief => ({
    status,
    agent: "claude",
    written: 0,
    takeaway: "",
    error: "",
    questions: 0,
    legacy: false,
    finished_at: null,
});

describe("从论文库发起精读", () => {
    it("点一篇就打开，没写过的同时开始写", async () => {
        const start = vi
            .spyOn(api, "requestInsight")
            .mockResolvedValue(nothing);
        vi.spyOn(api, "getInsight").mockResolvedValue(nothing);
        await openLibrary({ tasks: { a: {} } });
        rightClick("a");
        await choose("AI 精读");
        await flush();
        expect(start).toHaveBeenCalledWith("a", {
            action: "analyze",
            question: "",
        });
        expect($$(".insight-sheet")).toHaveLength(1);
    });

    it("选中几篇就在后台写，没有原文 PDF 的不算在内", async () => {
        const start = vi.spyOn(api, "batchInsights").mockResolvedValue({
            papers: { a: brief("running"), b: brief("done") },
            pace: null,
            abreast: 3,
        });
        await openLibrary({
            tasks: { a: {}, b: {}, page: { kind: "arxiv_html" } },
        });
        press("a", { metaKey: true });
        rightClick("a");
        await choose("为 2 篇做 AI 精读");
        await flush();
        const [{ action, tasks }] = start.mock.calls[0]!;
        expect(action).toBe("analyze");
        expect([...tasks].sort()).toEqual(["a", "b"]);
        expect(lastToast()).toBe("正在为 1 篇写精读，可以先去做别的");
    });

    it("网页版译本没有原文 PDF，不提供精读", async () => {
        await openLibrary({ tasks: { page: { kind: "arxiv_html" } } });
        rightClick("page");
        expect(menu()).not.toContain("AI 精读");
    });
});
