// @vitest-environment jsdom
// 一次翻译说成人话：做到哪一步、还要多久、卡在哪里，以及停止、接着译和换个办法。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    api,
    ApiError,
    type TaskError,
    type TaskSnapshot,
} from "../api/client";
import ProofSheet from "../library/ProofSheet";
import {
    createRemaining,
    percentOf,
    stepOf,
    troubleOf,
} from "../library/progress";
import {
    canRerun,
    engineMenu,
    remedyOf,
    rerun,
    stop,
    viaHtml,
    worthRerun,
} from "../library/runs";
import { resetRouterForTest, route } from "../router";
import { settingRoute } from "../settings/items";
import { settingsStore } from "../stores/settings";
import { taskStore } from "../stores/tasks";
import { toast } from "../stores/toastStore";
import { clearUndo, undo } from "../stores/undo";
import { mountToBody } from "./helpers";
import { flush, snap } from "./_taskkit";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

const broken = (code: string, over: Partial<TaskSnapshot> = {}) =>
    snap("t", {
        status: "fault",
        error: { code, message: "" } as TaskError,
        ...over,
    });
const translating = (done: number, total: number) =>
    snap("t", { status: "translating", counters: { done, total } });

beforeEach(() => {
    window.location.hash = "#/tasks";
    resetRouterForTest();
    toast.clear();
    clearUndo();
    vi.spyOn(api, "tasks").mockResolvedValue([]);
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("做到哪一步", () => {
    it("每一步都说在做什么，翻译时写真实的段数", () => {
        const at = (status: TaskSnapshot["status"], over = {}) =>
            stepOf(snap("t", { status, ...over }));
        expect(at("queued", { queue_position: 2 })).toBe("排队中，前面还有2篇");
        expect(at("fetching", { arxiv_id: "2612.00001" })).toBe("正在获取源码");
        expect(at("fetching", { kind: "pdf" })).toBe("正在读取文件");
        expect(at("translating")).toBe("正在准备翻译");
        expect(stepOf(translating(12, 80))).toBe("已译12 / 80段");
        expect(at("compiling")).toBe("正在排版PDF");
        expect(at("compiling", { kind: "docx" })).toBe("正在生成文件");
    });

    it("译到一成、看够十几秒之后才估计还要多久", () => {
        let now = 0;
        const remaining = createRemaining(() => now);
        expect(remaining(translating(0, 100))).toBe("");
        now = 30_000;
        expect(remaining(translating(6, 100))).toBe("");
        now = 60_000;
        // 一分钟译了 20 段，剩下 80 段还要四分钟
        expect(remaining(translating(20, 100))).toBe("约剩4分钟");
        now = 280_000;
        expect(remaining(translating(98, 100))).toBe("不到1分钟");
        // 排版要多久不知道，就不说
        expect(remaining(snap("t", { status: "compiling" }))).toBe("");
    });

    it("校样给读屏念出题目、进度和当前步骤", () => {
        mountToBody(() => (
            <ProofSheet
                task={snap("t", {
                    status: "translating",
                    progress: 36,
                    counters: { done: 3, total: 10 },
                })}
                title="图像优先视频编码"
            />
        ));
        const bar = document.querySelector("[role=progressbar]")!;
        expect(bar.getAttribute("aria-label")).toBe("图像优先视频编码");
        expect(bar.getAttribute("aria-valuenow")).toBe("36");
        expect(bar.getAttribute("aria-valuetext")).toBe("已译3 / 10段");
    });

    it("服务器给出越界的进度时仍落在 0 到 100", () => {
        expect(percentOf(snap("t", { status: "parsing", progress: -3 }))).toBe(
            0,
        );
        expect(percentOf(snap("t", { status: "parsing", progress: 140 }))).toBe(
            100,
        );
    });
});

describe("没译成的原因与办法", () => {
    it.each([
        ["no_latex_source", "翻译失败", "html"],
        ["compile", "没能排成PDF", "engine"],
        ["provider_auth", "需要密钥", "key"],
        ["arxiv_fetch", "翻译失败", "retry"],
        ["scanned_pdf", "翻译失败", "none"],
    ])("%s：短的写「%s」，办法是 %s", (code, short, remedy) => {
        const trouble = troubleOf(broken(code))!;
        expect(trouble).toMatchObject({ short, remedy });
        // 完整的一句说清原因或办法，不露出错误代号
        expect(trouble.text).toMatch(/。$/);
        expect(trouble.text).not.toContain(code);
    });

    it("没见过的错误代号也有一句能看懂的话", () => {
        expect(troubleOf(broken("something_new"))?.text).toBe("翻译没有完成。");
    });

    it("自己停下的不算出错，可以接着译", () => {
        const stopped = snap("t", { status: "cancelled" });
        expect(troubleOf(stopped)).toMatchObject({
            short: "已停止",
            calm: true,
        });
        expect(troubleOf(broken("compile"))?.calm).toBeUndefined();
        expect(remedyOf(stopped)?.label).toBe("接着翻译");
        expect(canRerun(stopped)).toBe(true);
        expect(troubleOf(snap("t", { status: "translating" }))).toBeUndefined();
    });

    describe("因为缺密钥停下的", () => {
        const waiting = snap("t", { status: "needs_auth", updated_at: 100 });

        it("还没有能用的模型时带去设置，还不能接着译", () => {
            vi.spyOn(settingsStore, "hasCredential").mockReturnValue(false);
            expect(troubleOf(waiting)).toMatchObject({ short: "需要密钥" });
            expect(canRerun(waiting)).toBe(false);
            const fix = remedyOf(waiting)!;
            expect(fix.label).toBe("去设置填写密钥");
            fix.run(document.body);
            expect(route()).toEqual(settingRoute("services"));
        });

        it("配好之后就是接着译，也不再当作出错", () => {
            vi.spyOn(settingsStore, "hasCredential").mockReturnValue(true);
            expect(troubleOf(waiting)).toMatchObject({
                short: "可以接着译",
                calm: true,
            });
            expect(canRerun(waiting)).toBe(true);
            expect(remedyOf(waiting)?.label).toBe("接着翻译");
        });

        it("渠道只是歇着时不叫人去填密钥", () => {
            vi.spyOn(settingsStore, "hasCredential").mockReturnValue(true);
            vi.spyOn(settingsStore, "resting").mockReturnValue(true);
            expect(troubleOf(waiting)?.text).toContain("过几分钟再接着翻译");
            expect(remedyOf(waiting)?.label).toBe("接着翻译");
        });

        it("多人部署时设置里没有渠道，去阅读页临时填写", () => {
            vi.spyOn(settingsStore, "serverMode").mockReturnValue(true);
            expect(troubleOf(waiting)?.text).not.toContain("设置");
            const fix = remedyOf(waiting)!;
            expect(fix.label).toBe("填写密钥");
            fix.run(document.body);
            expect(route()).toEqual({ page: "reader", taskId: "t" });
        });
    });

    it("密钥被渠道拒绝过的，在设置里改过渠道才请人再试", () => {
        const rejected = broken("provider_auth", { updated_at: 100 });
        const edited = vi.spyOn(settingsStore, "channelsEditedAt");
        edited.mockReturnValue(50);
        expect(remedyOf(rejected)?.label).toBe("去设置填写密钥");
        edited.mockReturnValue(150);
        expect(remedyOf(rejected)?.label).toBe("再试一次");
    });

    it("几篇一起接着译时，不算要换引擎、换原文和根本译不了的", () => {
        const worth = ["arxiv_fetch", "provider_auth", "something_new"];
        const not = ["compile", "no_latex_source", "scanned_pdf"];
        expect(worth.map((code) => worthRerun(broken(code)))).toEqual(
            worth.map(() => true),
        );
        expect(not.map((code) => worthRerun(broken(code)))).toEqual(
            not.map(() => false),
        );
        expect(worthRerun(snap("t", { status: "done" }))).toBe(false);
    });
});

describe("停止与重来", () => {
    it("停止之后可以撤销：等它停稳再接着译", async () => {
        const cancel = vi.spyOn(api, "cancel").mockResolvedValue(undefined);
        const retry = vi
            .spyOn(api, "retry")
            .mockResolvedValue({ task_id: "t" } as never);
        const look = vi
            .spyOn(api, "snapshot")
            .mockResolvedValueOnce(snap("t", { status: "translating" }))
            .mockResolvedValue(snap("t", { status: "cancelled" }));
        await stop([snap("t", { status: "translating", title: "Paper" })]);
        expect(cancel).toHaveBeenCalledWith("t");
        expect(toast.toasts().at(-1)?.text).toContain("译好的部分还在");
        vi.useFakeTimers();
        undo();
        await vi.advanceTimersByTimeAsync(100);
        expect(retry).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(400);
        expect(look).toHaveBeenCalledTimes(2);
        expect(retry).toHaveBeenCalledOnce();
    });

    const several = ["a", "b", "c"].map((id) =>
        snap(id, { status: "cancelled" }),
    );

    it("几篇接着译时按给出的先后排队，有没做成的不耽误后面的", async () => {
        const retry = vi
            .spyOn(api, "retry")
            .mockImplementation((id) =>
                id === "b"
                    ? Promise.reject(
                          new ApiError(409, "已经在另一次翻译里进行"),
                      )
                    : Promise.resolve({ task_id: id } as never),
            );
        await rerun(several);
        expect(retry.mock.calls.map(([id]) => id)).toEqual(["a", "b", "c"]);
        expect(toast.toasts().at(-1)?.text).toBe(
            "有1篇没能接着翻译：已经在另一次翻译里进行",
        );
        expect(api.tasks).toHaveBeenCalledOnce();
    });

    it("几篇一起停止时，刚好译完的不算没做成；撤销就是都接着译", async () => {
        const cancel = vi
            .spyOn(api, "cancel")
            .mockImplementation((id) =>
                id === "b"
                    ? Promise.reject(new ApiError(409, "已经译完"))
                    : Promise.resolve(undefined),
            );
        const retry = vi
            .spyOn(api, "retry")
            .mockResolvedValue({ task_id: "t" } as never);
        vi.spyOn(api, "snapshot").mockImplementation((id) =>
            Promise.resolve(snap(id, { status: "cancelled" })),
        );
        expect(await stop(several)).toBe(true);
        expect(cancel).toHaveBeenCalledTimes(3);
        expect(toast.toasts().at(-1)?.text).toBe(
            "已停止翻译3篇，译好的部分还在",
        );
        undo();
        await vi.waitFor(() => expect(retry).toHaveBeenCalledTimes(3));
    });

    it("换引擎时带上所选的那个，自动则交回系统挑选", async () => {
        const retry = vi
            .spyOn(api, "retry")
            .mockResolvedValue({ task_id: "t" } as never);
        // 列表还没更新时，先按已重新排队来显示
        vi.spyOn(api, "tasks").mockReturnValue(new Promise(() => {}));
        const task = broken("compile", { published_engine: "xelatex" });
        taskStore.upsert(task);
        await rerun([task]);
        expect(retry).toHaveBeenLastCalledWith("t", undefined);
        const items = engineMenu(task);
        expect(items.find((item) => item.checked)?.label).toBe("XeLaTeX");
        items.find((item) => item.label === "pdfLaTeX")!.run();
        expect(retry).toHaveBeenLastCalledWith("t", {
            options: { engine: "hjfy-pdflatex" },
        });
        items.find((item) => item.label === "自动选择")!.run();
        expect(retry).toHaveBeenLastCalledWith("t", { options: {} });
        expect(taskStore.task("t")?.status).toBe("queued");
    });

    it("改用网页版时保留原来的语言和术语，另起一次", async () => {
        vi.spyOn(api, "snapshot").mockResolvedValue(
            broken("no_latex_source", {
                arxiv_id: "2612.00001",
                target_lang: "zh-TW",
                glossary: "token=詞元",
                options: { concurrency: 6, idempotency_key: "旧的那次" },
            } as Partial<TaskSnapshot>),
        );
        const translate = vi
            .spyOn(api, "translate")
            .mockResolvedValue({ task_id: "new" } as never);
        remedyOf(broken("no_latex_source", { arxiv_id: "2612.00001" }))!.run(
            document.body,
        );
        await flush();
        expect(translate).toHaveBeenCalledWith("2612.00001", {
            target_lang: "zh-TW",
            glossary: "token=詞元",
            options: { concurrency: 6, source: "html" },
        });
        taskStore.unwatch("new");
    });

    it("改用网页版没提交成时说明原因；没有 arXiv 编号的不提交", async () => {
        const task = broken("no_latex_source", { arxiv_id: "2612.00001" });
        const look = vi.spyOn(api, "snapshot").mockResolvedValue(task);
        const translate = vi
            .spyOn(api, "translate")
            .mockRejectedValue(new ApiError(502, "网关 502", "fetch_failed"));
        expect(await viaHtml(task)).toBeUndefined();
        expect(toast.toasts().at(-1)?.text).toBe("网关 502");
        translate.mockClear();
        look.mockClear();
        expect(await viaHtml(broken("no_latex_source"))).toBeUndefined();
        expect(look).not.toHaveBeenCalled();
        expect(translate).not.toHaveBeenCalled();
    });
});
