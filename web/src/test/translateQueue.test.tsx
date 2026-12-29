// @vitest-environment jsdom
// 一次放进来几篇：逐条排队，一篇没成不影响别的，还没轮到的随时可以拿走。
import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

import { api, ApiError } from "../api/client";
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
        const answers: (() => void)[] = [];
        await openTranslate();
        vi.spyOn(api, "arxivPaper").mockImplementation(
            () =>
                new Promise((_, reject) => {
                    answers.push(() => reject(new ApiError(404, "没有这篇")));
                }),
        );
        await paste("2501.21001 2412.21002");
        expect(lines()).toEqual(Array(2).fill("正在 arXiv 上认这篇论文…"));
        answers[0]();
        await settle();
        expect(lines()).toEqual([
            "没有查到题目，仍然可以翻译",
            "正在 arXiv 上认这篇论文…",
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

    it("提交的时候不收新的，说一声再等几秒", async () => {
        const server = await openTranslate();
        await paste("2501.20001");
        const held = hold(
            server.translate as never,
            server.translate.getMockImplementation(),
        );
        await choose("开始翻译");
        await dropIn([file("late.tex")]);
        expect(words()).toContain("正在提交，等几秒再放进来");
        await held.next();
        expect(server.upload).not.toHaveBeenCalled();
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

describe("一次拖进几个文件", () => {
    it("各种文件都收，不能翻译的说明原因，其余照常", async () => {
        const server = await openTranslate();
        const { over } = await dropIn([
            file("notes.tex"),
            file("pack.share.zip"),
            file("table.xlsx"),
            file("scan.pdf", "", 81 * 1024 * 1024),
        ]);
        expect(over.defaultPrevented).toBe(true);
        await vi.waitFor(() => expect(names()).toEqual(["notes", "pack"]));
        expect(words()).toContain(
            "table.xlsx、scan.pdf：不支持这种文件。可以换成 PDF、TeX、Word 或 EPUB。",
        );
        await choose("翻译这 2 篇");
        await settle();
        expect(server.upload.mock.calls.map(([sent]) => sent.name)).toEqual([
            "notes.tex",
        ]);
        // 别人分享的译文包走导入，不当作源码上传
        expect(
            server.shareImport.mock.calls.map(([sent]) => sent.name),
        ).toEqual(["pack.share.zip"]);
    });

    it("超过大小的文件单独说明", async () => {
        await openTranslate();
        await dropIn([file("scan.pdf", "", 81 * 1024 * 1024)]);
        expect(words()).toContain("scan.pdf：文件超过 80 MB");
        expect(phase()).toBe("idle");
    });

    it("选中文字拖过来不算文件，页面不理会", async () => {
        await openTranslate();
        const over = new Event("dragover", {
            bubbles: true,
            cancelable: true,
        });
        Object.defineProperty(over, "dataTransfer", {
            value: { types: ["text/plain"], files: [] },
        });
        $$("main.home")[0].dispatchEvent(over);
        expect(over.defaultPrevented).toBe(false);
        expect($$(".home-stage")[0].dataset.dropping).toBeUndefined();
    });
});
