// @vitest-environment jsdom
// 翻译页的一篇论文：认出来，开始，就地看进度，去别的页面再回来还在，译好后去读。
import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

import { ApiError } from "../api/client";
import { translatePaper } from "../explore/papers";
import { navigate, route } from "../router";
import { askNew } from "../shell/inbox";
import { card } from "./_papers";
import {
    $$,
    choose,
    comeBack,
    dropIn,
    field,
    file,
    openTranslate,
    paste,
    phase,
    press,
    settle,
    snap,
    text,
    title,
    toasts,
    words,
} from "./_translatepage";

const R1 = {
    title: "DeepSeek-R1: Incentivizing Reasoning Capability",
    authors: ["Daya Guo", "Dejian Yang", "Haowei Zhang"],
    published: "2025-01-22",
    pages: 22,
};

/** 左边那页纸上印着的字 */
const sheet = () => text($$(".home-leaf")[0]);

describe("把一篇论文交给翻译页", () => {
    it("焦点不在输入框时粘贴链接也直接收下，写明是哪篇，等人按开始", async () => {
        const server = await openTranslate({ arxiv: { "2501.12948": R1 } });
        field().blur();
        const e = await paste("https://arxiv.org/abs/2501.12948");
        expect(e.defaultPrevented).toBe(true);
        expect(title()).toBe(R1.title);
        expect(words()).toContain("arXiv:2501.12948 · 2025 年 1 月 · 22 页");
        expect(words()).toContain("Daya Guo 等 3 人");
        expect(server.translate).not.toHaveBeenCalled();
        // 焦点已经在主按钮上，回车就能开始
        expect(text(document.activeElement)).toBe("开始翻译");
    });

    it("在别的输入框里粘贴时不插手", async () => {
        await openTranslate();
        const other = document.body.appendChild(
            document.createElement("textarea"),
        );
        const e = await paste("https://arxiv.org/abs/2501.12948", other);
        expect(e.defaultPrevented).toBe(false);
        expect(phase()).toBe("idle");
    });

    it("粘贴的不是链接时放进输入框去查题目，光标也在那里", async () => {
        await openTranslate();
        field().blur();
        await paste("attention is all you need");
        expect(field().value).toBe("attention is all you need");
        expect(document.activeElement).toBe(field());
    });

    it("从地址 #/arxiv/编号 来时认出论文，但不替人开始", async () => {
        const server = await openTranslate({
            arxiv: { "2501.12949": { title: "Linked Paper" } },
            at: "#/arxiv/2501.12949",
        });
        expect(title()).toBe("Linked Paper");
        expect(sheet()).toContain("Linked Paper");
        expect(server.translate).not.toHaveBeenCalled();
        // 地址换回翻译页，返回时不会又认一遍
        expect(route()).toEqual({ page: "home" });
    });

    it("别的页面交来的论文，题目和作者当场就有，页数等 arXiv 回答", async () => {
        const id = "2501.12951";
        const server = await openTranslate({ arxiv: { [id]: R1 } });
        const reply = server.lookUp.getMockImplementation()!;
        let answer!: () => void;
        const heard = new Promise<void>((done) => (answer = done));
        server.lookUp.mockImplementation((ids) => heard.then(() => reply(ids)));
        navigate({ page: "tasks" });
        translatePaper(
            card(`arxiv:${id}`, {
                arxiv_id: id,
                title: R1.title,
                authors: R1.authors,
                published: "2025-01-22T17:35:45Z",
            }),
        );
        await settle();
        expect(route()).toEqual({ page: "home" });
        expect(title()).toBe(R1.title);
        expect(sheet()).toContain(R1.title);
        expect(words()).toContain(`arXiv:${id} · 2025 年 1 月`);
        expect(words()).toContain("Daya Guo 等 3 人");
        expect(words()).not.toContain("正在 arXiv 上认");
        answer();
        await settle();
        expect(words()).toContain("22 页");
        expect(server.translate).not.toHaveBeenCalled();
    });

    it("查不到题目的编号照样可以开始", async () => {
        const server = await openTranslate();
        await paste("2501.12950");
        expect(title()).toBe("arXiv:2501.12950");
        expect(words()).toContain("没有查到这篇的题目，仍然可以开始翻译。");
        await choose("开始翻译");
        expect(server.translate).toHaveBeenCalledTimes(1);
        expect(server.translate.mock.calls[0][0]).toBe("2501.12950");
    });

    it("拖进来的浏览器链接也算；不是 arXiv 的说明该怎么办", async () => {
        await openTranslate({ arxiv: { "2501.12948": R1 } });
        await dropIn("https://example.com/paper.html");
        expect(words()).toContain("只认得 arXiv 的链接");
        await dropIn("https://arxiv.org/abs/2501.12948");
        expect(title()).toBe(R1.title);
    });
});

describe("开始以后", () => {
    const begin = async () => {
        const server = await openTranslate({
            arxiv: { "2501.12948": R1 },
            proof: [1, 0.4, 0],
        });
        await paste("2501.12948");
        await choose("开始翻译");
        await settle();
        const id = server.rows[0].task_id;
        return { server, id };
    };

    it("进度就在原处更新，不跳页", async () => {
        const { server, id } = await begin();
        expect(route()).toEqual({ page: "home" });
        expect(phase()).toBe("running");
        // 服务还不知道题目时，用刚才认出来的那个
        expect(title()).toBe(R1.title);
        expect(words()).toContain("正在排队");
        await server.tell(id, {
            status: "translating",
            progress: 41,
            counters: { done: 30, total: 84 },
        });
        expect(words()).toContain("已译 30 / 84 段");
        expect(words()).toContain("41%");
    });

    it("切到别的页面再回来，进度和正在译的那一页都还在", async () => {
        const { server, id } = await begin();
        await server.tell(id, {
            status: "translating",
            progress: 41,
            counters: { done: 30, total: 84 },
        });
        const pages = () => text($$(".home-strip small")[0]);
        await vi.waitFor(() => expect(pages()).toBe("2 / 3"));
        // 翻到最后一页去看，不再跟着进度
        $$(".home-strip-track")[0].focus();
        press("End");
        await settle();
        expect(pages()).toBe("3 / 3");

        await comeBack();
        expect(phase()).toBe("running");
        expect(words()).toContain("已译 30 / 84 段");
        expect(pages()).toBe("3 / 3");
        await choose("跟着进度");
        expect(pages()).toBe("2 / 3");
    });

    it("译好后焦点落在「开始阅读」，点了就去读，回来时台面是空的", async () => {
        const { server, id } = await begin();
        await server.tell(id, { status: "done", published_rev: 1 });
        expect(phase()).toBe("done");
        expect(words()).toContain("译好了");
        expect(text(document.activeElement)).toBe("开始阅读");
        // 结果就写在眼前，不用再弹提示
        expect(toasts()).toEqual([]);
        await choose("开始阅读");
        expect(route()).toMatchObject({ page: "reader", taskId: id });
        navigate({ page: "home" });
        await settle();
        expect(phase()).toBe("idle");
    });

    it("没有译成时说清原因，并给出能做的那件事", async () => {
        const { server, id } = await begin();
        await server.tell(id, {
            status: "fault",
            error: { code: "no_latex_source", message: "x" } as never,
        });
        expect(phase()).toBe("trouble");
        expect(words()).toContain("作者没有在 arXiv 提供 LaTeX 源码");
        expect(text(document.activeElement)).toBe("改用网页版翻译");
    });

    it("「再译一篇」让出台面，这一篇到下面的清单里继续", async () => {
        const { server, id } = await begin();
        await server.tell(id, { status: "translating", progress: 20 });
        await choose("再译一篇");
        expect(phase()).toBe("idle");
        expect(document.activeElement).toBe(field());
        const [row] = $$(".home-row");
        expect(text(row)).toContain("20%");
        // 点那一行又回到台上
        row.querySelector<HTMLElement>(".home-row-open")!.click();
        await settle();
        expect(phase()).toBe("running");
        expect($$(".home-row")).toHaveLength(0);
    });
});

describe("已经有译本的论文", () => {
    const DONE = snap("t_00000000000000aa", {
        arxiv_id: "2501.12948v1",
        title: R1.title,
        published_rev: 1,
    });

    it("直接说已经译好，主按钮是打开，不重新翻译", async () => {
        const server = await openTranslate({ tasks: [DONE] });
        await paste("https://arxiv.org/pdf/2501.12948v2");
        expect(title()).toBe(R1.title);
        expect(words()).toContain("已经译好。");
        expect(text(document.activeElement)).toBe("打开");
        press("Enter", { metaKey: true });
        await settle();
        expect(server.translate).not.toHaveBeenCalled();
        await choose("打开");
        expect(route()).toMatchObject({
            page: "reader",
            taskId: DONE.task_id,
        });
    });

    it("说了重新翻译才另译一版，旧的留着；反悔就回到原样", async () => {
        const server = await openTranslate({ tasks: [DONE] });
        await paste("2501.12948");
        await choose("重新翻译");
        expect(words()).toContain("会另译一版，已有的译本留着。");
        await choose("不用了");
        expect(text(document.activeElement)).toBe("打开");
        await choose("重新翻译");
        await choose("开始翻译");
        const [, body] = server.translate.mock.calls[0];
        expect(body?.options).toMatchObject({ prefer: "fresh" });
        expect(server.rows).toHaveLength(2);
    });

    it("译成别的语言的那一版不算", async () => {
        const server = await openTranslate({
            tasks: [{ ...DONE, target_lang: "en" }],
        });
        await paste("2501.12948");
        await choose("开始翻译");
        expect(server.translate).toHaveBeenCalledTimes(1);
    });

    it("正在翻译的那篇，粘贴后直接接上它的进度", async () => {
        const server = await openTranslate({
            tasks: [
                snap(DONE.task_id, {
                    ...DONE,
                    status: "translating",
                    published_rev: 0,
                    progress: 63,
                    counters: { done: 50, total: 80 },
                }),
            ],
        });
        await paste("https://arxiv.org/abs/2501.12948");
        expect(phase()).toBe("running");
        expect(words()).toContain("已译 50 / 80 段");
        expect(server.translate).not.toHaveBeenCalled();
    });

    const RUNNING = "t_00000000000000bb";
    it.each([
        ["编号单独给出", new ApiError(409, "duplicate", "dup", RUNNING)],
        ["编号写在说明里", new ApiError(409, `duplicate ${RUNNING}`)],
    ])("页面还不知道它在翻译时，由服务告知（%s）", async (_, answer) => {
        const server = await openTranslate();
        await paste("2501.12951");
        server.rows.push(
            snap(RUNNING, { arxiv_id: "2501.12951", status: "translating" }),
        );
        server.translate.mockRejectedValueOnce(answer);
        await choose("开始翻译");
        await settle();
        expect(phase()).toBe("running");
        expect(toasts()).toEqual(["这篇已经在翻译，直接看进度"]);
    });

    it("服务说重复却没说是哪一次时，照实写出来", async () => {
        const server = await openTranslate();
        await paste("2501.12960");
        server.translate.mockRejectedValueOnce(new ApiError(409, "重复了"));
        await choose("开始翻译");
        expect(phase()).toBe("ready");
        expect(words()).toContain("重复了");
    });
});

describe("提交没有成功", () => {
    it("原因写在论文下面，改好可以再按一次", async () => {
        const server = await openTranslate();
        await paste("2501.12952");
        server.translate.mockRejectedValueOnce(
            new ApiError(503, "队列满了，稍后再试"),
        );
        await choose("开始翻译");
        expect(phase()).toBe("ready");
        expect(words()).toContain("队列满了，稍后再试");
        await choose("开始翻译");
        await settle();
        expect(phase()).toBe("running");
    });

    it("渠道不认密钥时就地填一个再试；成功后不留着，也不写进设置", async () => {
        const server = await openTranslate();
        const { api } = await import("../api/client");
        const saved = vi.spyOn(api, "putSettings");
        await paste("2501.12953");
        server.translate.mockRejectedValueOnce(
            new ApiError(401, "密钥无效。", "auth_required"),
        );
        await choose("开始翻译");
        expect(words()).toContain("密钥无效。");
        expect(words()).toContain("填一个临时密钥继续，只用于这一次。");
        const input = $$<HTMLInputElement>(".home-key input")[0];
        expect(document.activeElement).toBe(input);
        input.value = " sk-temp ";
        input.dispatchEvent(new Event("input", { bubbles: true }));

        // 又失败时密钥还在，不用重填
        server.translate.mockRejectedValueOnce(
            new ApiError(401, "还是不行。", "auth_required"),
        );
        await choose("继续");
        expect($$<HTMLInputElement>(".home-key input")[0].value).toBe(
            " sk-temp ",
        );
        await choose("继续");
        await settle();
        expect(server.translate.mock.calls.map(([, , key]) => key)).toEqual([
            undefined,
            { apiKey: "sk-temp" },
            { apiKey: "sk-temp" },
        ]);
        expect(phase()).toBe("running");
        expect(saved).not.toHaveBeenCalled();

        // 下一篇不会再用这个密钥
        await choose("再译一篇");
        await paste("2501.12954");
        await choose("开始翻译");
        expect(server.translate.mock.lastCall?.[2]).toBeUndefined();
    });

    it("多人共用的服务没有设置页，密钥表单里也不提设置", async () => {
        const server = await openTranslate({
            health: { ok: true, version: "1.0", queue_depth: 0 } as never,
        });
        await paste("2501.12961");
        server.translate.mockRejectedValueOnce(
            new ApiError(401, "需要密钥。", "auth_required"),
        );
        await choose("开始翻译");
        const form = document.querySelector(".home-key")!;
        expect(form.querySelector("a")).toBeNull();
        const input = form.querySelector("input")!;
        input.value = "sk-a";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        // 在输入框里按回车就是提交
        form.dispatchEvent(
            new Event("submit", { bubbles: true, cancelable: true }),
        );
        await settle();
        expect(server.translate.mock.lastCall?.[2]).toEqual({
            apiKey: "sk-a",
        });
    });

    it("页面离开后才收到回答，不会把人拉回来", async () => {
        const server = await openTranslate();
        await paste("2501.12955");
        let answer!: (cause: unknown) => void;
        server.translate.mockReturnValueOnce(
            new Promise((_, reject) => (answer = reject)),
        );
        await choose("开始翻译");
        expect(words()).toContain("正在提交…");
        navigate({ page: "tasks" });
        await settle();
        answer(new ApiError(503, "队列满了"));
        await settle();
        expect(route()).toMatchObject({ page: "tasks" });
        navigate({ page: "home" });
        await settle();
        expect(words()).toContain("队列满了");
    });
});

describe("页面上的命令", () => {
    it("⌘↩ 开始翻译，在输入框里也一样", async () => {
        const server = await openTranslate();
        await paste("2501.12956");
        await choose("再加一篇");
        expect(document.activeElement).toBe(field());
        press("Enter", { metaKey: true });
        await settle();
        expect(server.translate).toHaveBeenCalledTimes(1);
    });

    it("「翻译新论文」让出输入框，正在翻译的不受影响", async () => {
        const server = await openTranslate();
        await paste("2501.12957");
        await choose("开始翻译");
        await settle();
        askNew();
        await settle();
        expect(document.activeElement).toBe(field());
        expect(phase()).toBe("idle");
        expect(server.cancel).not.toHaveBeenCalled();
        expect($$(".home-row")).toHaveLength(1);
    });

    it("停止可以撤销", async () => {
        const server = await openTranslate();
        await paste("2501.12958");
        await choose("开始翻译");
        await settle();
        await choose("停止");
        expect(server.cancel).toHaveBeenCalledWith(server.rows[0].task_id);
        expect(toasts()[0]).toContain("已停止翻译");
    });
});

describe("访达里拖来的单个文件", () => {
    it("写上文件名，开始后显示上传到哪里；认出的题目一起发给服务", async () => {
        const server = await openTranslate();
        await dropIn([
            file(
                "attention.tex",
                String.raw`\documentclass{article}\title{Attention, Again}\begin{document}\end{document}`,
            ),
        ]);
        await vi.waitFor(() => expect(title()).toBe("Attention, Again"));
        expect(words()).toContain("attention.tex");

        let report!: (loaded: number, total: number) => void;
        let done!: () => void;
        const real = server.upload.getMockImplementation()!;
        server.upload.mockImplementationOnce(
            (sent, fields, key, onProgress) =>
                new Promise((resolve) => {
                    report = onProgress!;
                    done = () => resolve(real(sent, fields, key, onProgress));
                }),
        );
        await choose("开始翻译");
        // 还没有进度时不编一个数字
        expect(words()).toContain("正在提交…");
        report(30, 120);
        expect(words()).toContain("正在上传 25%");
        report(120, 120);
        expect(words()).toContain("已上传，正在处理…");
        done();
        await settle();
        expect(phase()).toBe("running");
        expect(server.upload.mock.lastCall?.[1]?.title).toBe(
            "Attention, Again",
        );
        expect(server.translate).not.toHaveBeenCalled();
    });
});
