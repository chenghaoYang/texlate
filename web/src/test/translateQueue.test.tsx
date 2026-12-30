// @vitest-environment jsdom
// 一次放进来几篇：逐条排队，一篇没成不影响别的，还没轮到的随时可以拿走。
import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

import { ApiError, type ArxivPapers } from "../api/client";
import { handFiles } from "../shell/inbox";
import {
    $$,
    choose,
    dropIn,
    file,
    openTranslate,
    paste,
    phase,
    queue,
    settle,
    snap,
    text,
    title,
    words,
} from "./_translatepage";

const TITLES = {
    "2501.12948": { title: "DeepSeek-R1", published: "2025-01-22" },
    "2412.19437": { title: "DeepSeek-V3", published: "2024-12-27" },
    "2301.12345": { title: "Third Paper", published: "2023-01-28" },
};
const THREE = `看这几篇：
https://arxiv.org/abs/2501.12948
https://arxiv.org/pdf/2412.19437v2，还有 arXiv:2301.12345`;

const names = () => queue().map((row) => row.split(" | ")[0]);
const lines = () => queue().map((row) => row.split(" | ")[1]);
/** 左边摆着的是清单里的哪一篇 */
const shown = () => text($$(".home-queue > [data-front] span")[0]);
const buttons = () => $$(".home-queue .ui-icon").map((el) => el.ariaLabel);

/** 让提交停在半路，返回放行的办法 */
function hold(mock: { mockImplementation(fn: never): unknown }, real: unknown) {
    const waiting: (() => void)[] = [];
    mock.mockImplementation(
        ((...given: unknown[]) =>
            new Promise((resolve, reject) => {
                waiting.push(() =>
                    (real as (...given: unknown[]) => Promise<unknown>)(
                        ...given,
                    ).then(resolve, reject),
                );
            })) as never,
    );
    return {
        waiting,
        async next() {
            waiting.shift()!();
            await settle();
        },
    };
}

describe("一次放进来几篇", () => {
    it("贴一段带几条链接的文字，逐条列出来；点一行右边就换成那一篇", async () => {
        await openTranslate({
            arxiv: {
                "2501.12948": TITLES["2501.12948"],
                "2412.19437v2": TITLES["2412.19437"],
                "2301.12345": TITLES["2301.12345"],
            },
        });
        await paste(THREE);
        expect(title()).toBe("3 篇论文");
        expect(names()).toEqual(["DeepSeek-R1", "DeepSeek-V3", "Third Paper"]);
        expect(text($$(".home-actions .ui-pill")[0])).toBe("翻译这 3 篇");
        const front = () => text($$(".home-front b")[0]);
        await vi.waitFor(() => expect(front()).toBe("DeepSeek-R1"));
        $$(".home-queue > li > button:first-child")[2].click();
        expect(front()).toBe("Third Paper");
    });

    it("拿走别的一篇，左边不变；拿走左边那一篇，换成它后面的", async () => {
        await openTranslate();
        await paste("2501.20001 2412.20002 2301.20003");
        $$(".home-queue > li > button:first-child")[1].click();
        await choose("不译《arXiv:2501.20001》");
        expect(shown()).toBe("arXiv:2412.20002");
        await choose("不译《arXiv:2412.20002》");
        expect(title()).toBe("arXiv:2301.20003");
    });

    it("还在认的写正在认，查不到题目的写仍然可以翻译", async () => {
        const server = await openTranslate();
        let answer!: (found: ArxivPapers) => void;
        server.lookUp.mockReturnValueOnce(
            new Promise((resolve) => (answer = resolve)),
        );
        await paste("2501.21001 2412.21002");
        expect(lines()).toEqual(Array(2).fill("正在 arXiv 上认这篇论文…"));
        const known = {
            arxiv_id: "2412.21002",
            title: "Second Paper",
            published: "2024-12-30",
        };
        answer({ papers: { "2412.21002": known } });
        await settle();
        expect(queue()).toEqual([
            "arXiv:2501.21001 | 没有查到题目，仍然可以翻译",
            "Second Paper | arXiv:2412.21002 · 2024 年 12 月",
        ]);
    });

    it("同一篇贴两次只算一篇", async () => {
        await openTranslate();
        await paste("2501.20001 2412.20002");
        await paste("https://arxiv.org/abs/2412.20002v3");
        expect(queue()).toHaveLength(2);
    });

    it("逐篇提交，前一篇有了回答才送下一篇，最后第一篇回到台上", async () => {
        const server = await openTranslate();
        const real = server.translate.getMockImplementation();
        await paste("2501.20001 2412.20002");
        const held = hold(server.translate as never, real);
        await choose("翻译这 2 篇");
        expect(words()).toContain("正在提交第 1 篇，共 2 篇");
        expect(held.waiting).toHaveLength(1);
        await held.next();
        expect(words()).toContain("正在提交第 2 篇，共 2 篇");
        await held.next();
        expect(server.translate.mock.calls.map(([id]) => id)).toEqual([
            "2501.20001",
            "2412.20002",
        ]);
        expect(phase()).toBe("running");
        expect(words()).toContain("arXiv:2501.20001");
        // 另一篇在下面的清单里继续
        expect($$(".home-row")).toHaveLength(1);
    });

    it("还没轮到的可以逐条拿走，正在送的那一篇不行", async () => {
        const server = await openTranslate();
        const real = server.translate.getMockImplementation();
        await paste("2501.20001 2412.20002 2301.20003");
        const held = hold(server.translate as never, real);
        await choose("翻译这 3 篇");
        expect(buttons()).toEqual([
            "不译《arXiv:2412.20002》",
            "不译《arXiv:2301.20003》",
        ]);
        expect(words()).toContain("正在提交第 1 篇，共 3 篇");
        await choose("不译《arXiv:2412.20002》");
        expect(words()).toContain("正在提交第 1 篇，共 2 篇");
        await held.next();
        expect(words()).toContain("正在提交第 2 篇，共 2 篇");
        await held.next();
        expect(server.translate.mock.calls.map(([id]) => id)).toEqual([
            "2501.20001",
            "2301.20003",
        ]);
    });

    it("一篇没成不影响后面的，没成的留下来写着原因", async () => {
        const server = await openTranslate();
        await paste("2501.20001 2412.20002 2301.20003");
        const real = server.translate.getMockImplementation()!;
        server.translate.mockImplementation((id, ...rest) =>
            id === "2412.20002"
                ? Promise.reject(new ApiError(503, "队列满了"))
                : real(id, ...rest),
        );
        await choose("翻译这 3 篇");
        await settle();
        expect(server.rows.map((row) => row.arxiv_id)).toEqual([
            "2501.20001",
            "2301.20003",
        ]);
        // 只剩这一篇，直接写明是哪篇、为什么
        expect(title()).toBe("arXiv:2412.20002");
        expect(words()).toContain("队列满了");
        expect($$(".home-row")).toHaveLength(2);
    });

    it("提交的时候又来的先收着，提交完再上台，等人说开始", async () => {
        const server = await openTranslate();
        await paste("2501.20001");
        const held = hold(
            server.translate as never,
            server.translate.getMockImplementation(),
        );
        await choose("开始翻译");
        // 从访达打开的文件由外壳转交，与拖进来的走同一条路
        handFiles([file("late.tex")]);
        await dropIn([file("table.xlsx")]);
        // 收不下的当场就说
        expect(words()).toContain("table.xlsx：不支持这种文件");
        await paste("2412.20002 2501.20001");
        expect(words()).toContain("又收到 2 篇，提交完就放上来");
        expect(title()).toBe("arXiv:2501.20001");
        await held.next();
        expect(names()).toEqual(["late", "arXiv:2412.20002"]);
        expect(words()).not.toContain("又收到");
        expect(server.upload).not.toHaveBeenCalled();
        expect(server.translate).toHaveBeenCalledTimes(1);
        // 刚才提交的那篇在下面的清单里继续
        expect($$(".home-row")).toHaveLength(1);
    });

    it("没提交成的留在台上时，后来的排在它后面，填密钥的地方还在", async () => {
        const server = await openTranslate();
        await paste("2501.20001");
        const held = hold(server.translate as never, () =>
            Promise.reject(new ApiError(401, "密钥无效。", "auth_required")),
        );
        await choose("开始翻译");
        await paste("2412.20002");
        await held.next();
        expect(names()).toEqual(["arXiv:2501.20001", "arXiv:2412.20002"]);
        expect(lines()[0]).toBe("密钥无效。");
        expect($$(".home-key input")).toHaveLength(1);
    });

    it("已经译好的跳过，正在翻译的也不重复提交", async () => {
        const server = await openTranslate({
            tasks: [
                snap("t_00000000000000a1", {
                    arxiv_id: "2501.20001",
                    title: "DeepSeek-R1",
                    published_rev: 1,
                }),
                snap("t_00000000000000a2", {
                    arxiv_id: "2412.20002",
                    title: "DeepSeek-V3",
                    status: "translating",
                }),
            ],
        });
        await paste("2501.20001 2412.20002 2301.20003");
        expect(queue()[0]).toContain("已译好");
        expect(queue()[1]).toContain("正在翻译");
        await choose("开始翻译");
        await settle();
        expect(server.translate.mock.calls.map(([id]) => id)).toEqual([
            "2301.20003",
        ]);
    });
});
