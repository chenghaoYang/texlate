// @vitest-environment jsdom
// 过程：每一步做了什么，从哪篇论文里摘了哪些话；以及来源里只看过摘要的论文。
import { expect, it, vi } from "vitest";
import type { AskStep, Cite } from "../api/client";
import { s } from "../explore/ask/strings";
import { $, bars, open, serve, thread, turn, words } from "./_askkit";
import { card } from "./_papers";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

const cite = (paper: string, page: number | null): Cite => ({
    paper,
    page,
    quote: "Lower is better.",
    found: true,
    numbers: true,
    said: [],
});
const step = (label: string, quotes: AskStep["quotes"] = []): AskStep => ({
    label,
    detail: quotes.length ? `摘出${quotes.length}处原文` : "",
    state: "done",
    quotes,
});
const papers = {
    "task:t_1": card("task:t_1", { short_zh: "GRPO" }),
    "arxiv:9": card("arxiv:9", { short_zh: "LEND" }),
};

it("读过论文的那一步点开，看摘了哪些话、各在哪里；没有摘的不能点", async () => {
    const quotes = [
        { says: "目标是越低越好。", at: "第 2 节", cite: cite("task:t_1", 3) },
        { says: "摘要里也这么说。", at: "摘要", cite: cite("task:t_1", null) },
    ];
    serve(
        thread(
            "a",
            [turn("问题", { steps: [step("读论文", quotes), step("写回答")] })],
            { papers },
        ),
    );
    await open("#/ask/a");
    $(".ask-process > .ask-fold").click();
    const steps = document.querySelectorAll(".ask-process ol > li");
    expect(steps[1].querySelector("button")).toBeNull();
    const fold = steps[0].querySelector("button")!;
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    fold.click();
    expect(fold.getAttribute("aria-expanded")).toBe("true");
    // 摘要没有页码，标签上写的就是“摘要”，不再写一遍
    expect(words(".ask-process ul li")).toEqual([
        "目标是越低越好。 第 2 节 p.3",
        "摘要里也这么说。  摘要",
    ]);
    fold.click();
    expect(document.querySelector(".ask-process ul")).toBeNull();
});

it("正在做的那一步，收着时写在这一行，摊开以后只写在下面", async () => {
    const running: AskStep = {
        ...step("读论文"),
        detail: "第 3 页",
        state: "running",
    };
    serve(
        thread("a", [
            turn("问题", {
                status: "running",
                finished_at: null,
                steps: [step("挑论文"), running],
                blocks: [bars()],
            }),
        ]),
        // 问过几次以后，步骤一开始是收着的
        ...["b", "c"].map((id) => thread(id, [turn("以前的问题")])),
    );
    await open("#/ask/a");
    const line = $(".ask-process > .ask-fold");
    expect(line.textContent).toContain("读论文第 3 页");
    line.click();
    expect(line.textContent).toBe(s.answering);
    expect(words(".ask-process ol > li")).toEqual(["挑论文", "读论文第 3 页"]);
});

it("只看过摘要的论文，在来源里写明没有读正文", async () => {
    serve(
        thread(
            "a",
            [
                turn("问题", {
                    blocks: [
                        {
                            type: "prose",
                            text: "两篇都说越低越好。[1][2]",
                            cites: [cite("task:t_1", 3), cite("arxiv:9", null)],
                        },
                    ],
                }),
            ],
            { papers },
        ),
    );
    await open("#/ask/a");
    expect(words(".ask-sources li > p")).toEqual([" p.3", ` 摘要${s.unread}`]);
});
