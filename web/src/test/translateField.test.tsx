// @vitest-environment jsdom
// 唯一的输入框：打编号、贴链接、按题目查，以及认不出时怎么说。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

import type { DiscoverHit } from "../api/client";
import {
    $$,
    field,
    hits,
    openTranslate,
    phase,
    press,
    snap,
    title,
    words,
} from "./_translatepage";

const hit = (paperId: string, name: string) =>
    ({ paperId, title: name }) as DiscoverHit;
const HITS = [
    hit("2501.14001", "Attention Residuals"),
    hit("2412.14002", "Attention, Revisited"),
    // 不是 arXiv 上的，译不了
    hit("not-an-id", "A Blog Post"),
];
const chosen = () =>
    $$(".home-hits li").findIndex((el) => el.ariaSelected === "true");

/** 打字；定时器是假的，等多久由用例说 */
async function write(value: string, wait = 0) {
    field().focus();
    field().value = value;
    field().dispatchEvent(new Event("input", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(wait);
}
const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);

async function open(given: Parameters<typeof openTranslate>[0] = {}) {
    vi.useRealTimers();
    const server = await openTranslate(given);
    vi.useFakeTimers();
    return server;
}
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("按题目查", () => {
    it("停下 300 毫秒才去查，一直在打就只查最后一次", async () => {
        const server = await open({ hits: HITS });
        await write("atten", 200);
        await write("attention", 299);
        expect(server.search).not.toHaveBeenCalled();
        await later(1);
        expect(server.search.mock.calls).toEqual([["attention"]]);
        expect(hits()).toEqual([
            "Attention Residuals2025 年 1 月",
            "Attention, Revisited2024 年 12 月",
        ]);
    });

    it("先发出去、后回来的旧答案不会盖住新的", async () => {
        const server = await open();
        const answers: ((found: DiscoverHit[]) => void)[] = [];
        server.search.mockImplementation(
            () => new Promise((resolve) => answers.push(resolve)),
        );
        await write("first query", 300);
        await write("second query", 300);
        answers[1]([HITS[1]]);
        await later(0);
        answers[0]([HITS[0]]);
        await later(0);
        expect(hits()[0]).toContain("Attention, Revisited");
    });

    it("上下键在几篇之间循环，回车选中，Esc 先清空文字", async () => {
        await open({ hits: HITS });
        await write("attention", 300);
        expect(chosen()).toBe(0);
        press("ArrowUp");
        expect(chosen()).toBe(1);
        press("ArrowDown");
        expect(chosen()).toBe(0);
        press("ArrowDown");
        press("Enter");
        await later(0);
        expect(phase()).toBe("ready");
        // 清单里已经写着题目，不用等 arXiv 再说一遍
        expect(title()).toBe("Attention, Revisited");
        expect(words()).toContain("arXiv:2412.14002 · 2024 年 12 月");

        vi.useRealTimers();
        await open({ hits: HITS });
        await write("attention", 300);
        press("Escape");
        expect(field().value).toBe("");
        expect(hits()).toEqual([]);
    });

    it("还在查的时候回车不会选中上一次的结果", async () => {
        await open({ hits: HITS });
        await write("attention", 300);
        await write("attention residual", 100);
        press("Enter");
        expect(phase()).toBe("idle");
    });

    it("库里已经译好的，在那一行上标出来", async () => {
        await open({
            hits: HITS,
            tasks: [
                snap("t_00000000000000c1", {
                    arxiv_id: "2501.14001",
                    published_rev: 1,
                }),
            ],
        });
        await write("attention", 300);
        expect(hits()[0]).toMatch(/已译$/);
        expect(hits()[1]).not.toMatch(/已译$/);
    });

    it("没有找到、查不了、写的是中文题目，各有各的说法", async () => {
        const server = await open();
        await write("nothing like this", 300);
        expect(words()).toContain("没有找到这个题目");
        server.search.mockRejectedValueOnce(new Error("超时"));
        await write("another title", 300);
        expect(words()).toContain("暂时查不了题目");
        await write("注意力机制", 300);
        expect(words()).toContain("按题目查找要用英文原题。");
        expect(server.search).toHaveBeenCalledTimes(2);
    });
});

describe("编号和链接", () => {
    it("打完编号就列出来，停一下再问题目，不当作题目去查", async () => {
        const server = await open({
            arxiv: { "2501.14003": { title: "Known Paper", authors: ["A B"] } },
        });
        await write("2501.14003");
        expect(hits()).toEqual(["arXiv:2501.14003正在 arXiv 上认这篇论文…"]);
        await later(250);
        expect(hits()).toEqual(["Known PaperA B"]);
        await later(1000);
        expect(server.search).not.toHaveBeenCalled();
    });

    it("没打完的编号不出错；按回车才说检查数字，再改就不说了", async () => {
        const server = await open();
        await write("2501.1400", 1000);
        expect(words()).not.toContain("没有这样的");
        press("Enter");
        expect(words()).toContain("没有这样的 arXiv 编号，检查一下数字。");
        await write("2501.14004");
        expect(words()).not.toContain("没有这样的");
        expect(server.search).not.toHaveBeenCalled();
    });

    it("别处的链接说明可以改用 PDF", async () => {
        const server = await open();
        await write("https://openreview.net/forum?id=abc", 1000);
        expect(words()).toContain("只认得 arXiv 的链接");
        expect(server.search).not.toHaveBeenCalled();
    });
});
