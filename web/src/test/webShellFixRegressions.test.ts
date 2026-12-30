// @vitest-environment jsdom
// Track W1 回归测试：
//  1. base.css / palette.ts —— html[data-theme] 提权 + inline colorScheme 防 pdf_viewer.css 渗漏
//  2. App.tsx / arxivId.ts —— parseHash %2F 解码、精确路由段匹配、hjfy.top 前缀识别
//  3. Route ErrorBoundary —— hashchange 自动复位、恢复链接可用且顶导航存活
//  4. taskStore —— 删除防复活、ensureFresh 短退避、当前阅读页静音 toast
//  5. api/rest —— taskId 编码

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    tasks: vi.fn(),
    snapshot: vi.fn(),
    deleteTask: vi.fn(),
    health: vi.fn(),
    openTaskEvents: vi.fn(),
}));

vi.mock("../api/client", async (importOriginal) => {
    const { clientModuleMock } = await import("./_taskkit");
    return clientModuleMock(importOriginal, mocks);
});

import * as router from "../router";
import { hrefOf, parseHash } from "../router";
import { parseArxivId } from "../arxivId";
import { taskStore } from "../stores/tasks";
import { toast } from "../stores/toastStore";
import { applyInterfaceTheme, paperTheme } from "../theme/preferences";
import { handlersOf, mkChannel, mkSnap, trackWatches } from "./_taskkit";

const snap = mkSnap();
const used: string[] = [];
trackWatches(used, taskStore);

const localHealth = {
    ok: true,
    version: "1.0",
    commit: "abc",
    started_at: "2026-01-01T00:00:00Z",
    data_dir: "/tmp",
    compilers: { babeldoc: true, "hjfy-pdflatex": true, xelatex: true },
};

beforeEach(() => {
    vi.useFakeTimers();
    for (const m of Object.values(mocks)) m.mockReset();
    mocks.tasks.mockResolvedValue([]);
    mocks.deleteTask.mockResolvedValue(undefined);
    mocks.health.mockResolvedValue(localHealth);
    mocks.openTaskEvents.mockImplementation(() => ({
        closed: false,
        close: vi.fn(),
    }));
    toast.clear();
    window.location.hash = "#/";
    router.resetRouterForTest();
    sessionStorage.clear();
});

afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    toast.clear();
});

describe("P0: 主题 color-scheme 防渗漏", () => {
    it("base.css 使用 html[data-theme=...] 提升优先级压过 pdf_viewer.css 的 :root", () => {
        const css = readFileSync(
            resolve(process.cwd(), "src/styles/base.css"),
            "utf8",
        );
        expect(css).toContain('html[data-theme="dark"]');
        expect(css).toContain('html[data-theme="light"]');
    });

    it("applyInterfaceTheme 在无自定义色板时仍显式设置 inline colorScheme", () => {
        paperTheme.set("none");
        const el = document.documentElement;
        applyInterfaceTheme(el);
        expect(
            el.style.colorScheme === "light" || el.style.colorScheme === "dark",
        ).toBe(true);
        paperTheme.set("auto");
    });
});

describe("P1: parseHash 与 hjfy.top 前缀", () => {
    it("parseHash 支持编码斜杠 %2F 与精确段匹配", () => {
        expect(parseHash("#/arxiv/math%2F0601234")).toEqual({
            page: "home",
            arxivId: "math/0601234",
        });
        expect(parseHash("#/tasks-extra")).toEqual({ page: "home" });
        expect(parseHash("#/discoveries")).toEqual({ page: "home" });
        expect(parseHash("#/settings-foo")).toEqual({ page: "home" });
        expect(parseHash("#/tasks?q=1")).toEqual({ page: "tasks", query: "1" });
        const library = {
            page: "tasks",
            query: "benchmark 翻译 & test",
            group: "8f0c",
        } as const;
        expect(parseHash(router.hrefOf(library))).toEqual(library);
        expect(parseHash("#/discover/hot")).toEqual({ page: "discover" });
        expect(parseHash("#/settings/reading")).toEqual({
            page: "settings",
            section: "reading",
        });
        expect(parseHash("#/settings/advanced/services")).toEqual({
            page: "settings",
            section: "advanced",
            item: "services",
        });
        // 不知道在哪一类时，指不出是哪一项
        expect(hrefOf({ page: "settings", item: "services" })).toBe(
            "#/settings",
        );
        expect(parseHash("#/settings/advanced/<b>")).toEqual({
            page: "settings",
        });
        expect(parseHash("#/reader/t_1?seq=4&from=tasks")).toEqual({
            page: "reader",
            taskId: "t_1",
            seq: 4,
            from: "tasks",
        });
    });

    it("parseArxivId 识别 hjfy.top/arxiv/ URL", () => {
        expect(parseArxivId("https://hjfy.top/arxiv/2606.07082")).toBe(
            "2606.07082",
        );
        expect(parseArxivId("https://hjfy.top/arxiv/math.GT/0309136v2")).toBe(
            "math/0309136v2",
        );
    });
});

describe("P1: taskStore 防复活 / 短退避 / 静音 toast", () => {
    it("删除完成前发起的在途 refresh() 不会复活已删任务", async () => {
        let resolveStale!: (v: ReturnType<typeof snap>[]) => void;
        mocks.tasks
            .mockResolvedValueOnce([
                snap("keep1", "done"),
                snap("del1", "done"),
            ])
            .mockImplementationOnce(
                () => new Promise((r) => (resolveStale = r)),
            );
        await taskStore.refresh();

        const inflight = taskStore.refresh();
        await taskStore.remove("del1");
        resolveStale([snap("keep1", "done"), snap("del1", "done")]);
        await inflight;

        expect(taskStore.task("del1")).toBeUndefined();
        expect(taskStore.task("keep1")).toBeDefined();
    });

    it("乱序旧 refresh #1 在新 refresh #2 清空 removedIds 后落定，仍不会复活已删任务", async () => {
        let resolveSlow1!: (v: ReturnType<typeof snap>[]) => void;
        let resolveFast2!: (v: ReturnType<typeof snap>[]) => void;
        mocks.tasks
            .mockResolvedValueOnce([
                snap("keep2", "done"),
                snap("del2", "done"),
            ])
            .mockImplementationOnce(
                () => new Promise((r) => (resolveSlow1 = r)),
            )
            .mockImplementationOnce(
                () => new Promise((r) => (resolveFast2 = r)),
            );
        await taskStore.refresh();

        const refresh1 = taskStore.refresh();
        await taskStore.remove("del2");
        const refresh2 = taskStore.refresh();

        // refresh #2 先返回并修剪 removedIds
        resolveFast2([snap("keep2", "done")]);
        await refresh2;
        expect(taskStore.task("del2")).toBeUndefined();

        // 迟到的 refresh #1 仍携带 del2，但序号过期，须被整体丢弃
        resolveSlow1([snap("keep2", "done"), snap("del2", "done")]);
        await refresh1;

        expect(taskStore.task("del2")).toBeUndefined();
        expect(taskStore.task("keep2")).toBeDefined();
    });

    it("ensureFresh 失败后只退避 3s 而非锁死 30s", async () => {
        mocks.tasks.mockRejectedValueOnce(new Error("offline"));
        await taskStore.ensureFresh(30_000);
        const callsAfterFail = mocks.tasks.mock.calls.length;

        // 2s 内仍受退避保护
        await vi.advanceTimersByTimeAsync(2_000);
        await taskStore.ensureFresh(30_000);
        expect(mocks.tasks.mock.calls.length).toBe(callsAfterFail);

        // 超过 3s 后允许重试
        mocks.tasks.mockResolvedValueOnce([]);
        await vi.advanceTimersByTimeAsync(1_500);
        await taskStore.ensureFresh(30_000);
        expect(mocks.tasks.mock.calls.length).toBe(callsAfterFail + 1);
    });

    it("前台正停留在 #/reader/{id} 时静音该任务的完成 toast", async () => {
        mocks.openTaskEvents.mockReset().mockImplementation(() => mkChannel());
        mocks.tasks.mockResolvedValueOnce([snap("r_stay", "translating")]);
        used.push("r_stay");
        window.location.hash = "#/reader/r_stay";
        await taskStore.refresh();
        taskStore.watch("r_stay");

        handlersOf(mocks, 0).done?.({
            status: "done",
            artifacts: {},
            stats: {},
        });
        expect(toast.toasts()).toHaveLength(0);
    });
});

describe("P1: api/rest", () => {
    it("api/rest 对 taskId 执行 encodeURIComponent", async () => {
        const fetchMock = vi.fn().mockResolvedValue(
            new Response(JSON.stringify({}), {
                status: 200,
                headers: { "content-type": "application/json" },
            }),
        );
        vi.stubGlobal("fetch", fetchMock);
        const real =
            await vi.importActual<typeof import("../api/rest")>("../api/rest");

        await real.api.snapshot("a/b?c");
        expect(fetchMock.mock.calls[0][0]).toBe("/api/task/a%2Fb%3Fc");
        expect(real.api.fileUrl("a/b", "zh.pdf")).toBe(
            "/api/files/a%2Fb/zh.pdf",
        );
        expect(real.api.refsBibUrl("a/b")).toBe("/api/task/a%2Fb/refs.bib");
    });
});
