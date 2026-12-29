// @vitest-environment jsdom
// Phase 3 Track 4 回归测试：
//   - P0 #17: mergeRichTask 保护富 TaskSnapshot 不被稀疏 /api/tasks 洗掉
//   - P0 #18: taskStats 格式化 / by_stage 表格 / 告警标签解析与折叠 / TaskRow published_engine 徽章
//   - P0 #19: PDF 视图 markedContent & seqIndex 命中 + chunk.retx 命令解锁 + PDF ?seq=N 深链
//   - Channels: FetchModelsModal 默认不选、搜索过滤、上限计数与 cap 守卫
//   - i18n: 中英文标点助手 parity

import { afterEach, describe, expect, it, vi } from "vitest";
import { createSignal, untrack } from "solid-js";
import { createRoot } from "solid-js";
import { render } from "solid-js/web";
import type { TaskSnapshot } from "../api/client";
import { mergeRichTask } from "../reader/state/readerStore";
import { createNavController } from "../reader/state/navController";
import { snapshotHit } from "../reader/cmd/hitContext";
import {
    makeCmdCtx,
    registerCommands,
    Registry,
    type CmdCtx,
} from "../reader/cmd/commands";
import { buildSeqIndex } from "../reader/pdf/pdfSeq";
import {
    fmtCompactTokens,
    fmtInt,
    fmtThroughput,
    mergeResultStats,
    orderedStageUsage,
    parseWarningTag,
} from "../taskStats";
import { StatsDetails, WarningsList } from "../reader/chrome/ResultViews";
import TaskRow from "../components/TaskRow";
import { hrefOf, navigate, parseHash, resetRouterForTest } from "../router";
import FetchModelsModal from "../channels/FetchModelsModal";
import type { FetchState } from "../channels/model";
import {
    bracketTag,
    colonJoin,
    dashJoin,
    labelColon,
    listJoin,
    parenText,
} from "../i18n";

let dispose: (() => void) | undefined;
afterEach(() => {
    dispose?.();
    dispose = undefined;
    document.body.innerHTML = "";
    window.location.hash = "";
});

function makeSnap(over: Partial<TaskSnapshot> = {}): TaskSnapshot {
    return {
        task_id: "t_1",
        kind: "arxiv",
        status: "done",
        progress: 100,
        message: "",
        counters: { total: 10, done: 10, tokens: 1428391 },
        error: null,
        artifacts: { zh_pdf: "/api/files/t_1/zh.pdf" },
        warnings: ["[compile] font fallback"],
        published_rev: 1,
        published_engine: "hjfy-pdflatex",
        last_seq: 42,
        created_at: 1700000000,
        updated_at: 1700000100,
        model: "deepseek-chat",
        usage: {
            calls: 12,
            prompt_tokens: 1000000,
            completion_tokens: 428391,
            cached_tokens: 650000,
            cache_write_tokens: 12000,
            reasoning_tokens: 5000,
            truncated_calls: 1,
            cache_hit_rate: 0.65,
            latency_s: 120,
            by_stage: {
                translate: {
                    calls: 10,
                    prompt_tokens: 900000,
                    cached_tokens: 600000,
                    completion_tokens: 400000,
                    latency_s: 100,
                },
                autogloss: {
                    calls: 2,
                    prompt_tokens: 100000,
                    cached_tokens: 50000,
                    completion_tokens: 28391,
                    latency_s: 20,
                },
            },
        },
        options: { engine: "auto", concurrency: 4 },
        glossary: "foo = bar",
        ...over,
    };
}

describe("P0 #17: mergeRichTask protects rich snapshot against sparse /api/tasks", () => {
    it("retains usage, warnings, artifacts, options, glossary when incoming row omits those keys", () => {
        const rich = makeSnap();
        const sparse = {
            task_id: rich.task_id,
            kind: rich.kind,
            status: rich.status,
            progress: rich.progress,
            message: rich.message,
            counters: rich.counters,
            error: null,
            published_rev: rich.published_rev,
            published_engine: rich.published_engine,
            last_seq: rich.last_seq,
            created_at: rich.created_at,
            updated_at: 1700000200,
            model: rich.model,
        } as TaskSnapshot;
        const merged = mergeRichTask(rich, sparse);
        expect(merged.usage).toEqual(rich.usage);
        expect(merged.warnings).toEqual(rich.warnings);
        expect(merged.artifacts).toEqual(rich.artifacts);
        expect(merged.options).toEqual(rich.options);
        expect(merged.glossary).toEqual(rich.glossary);
        expect(merged.updated_at).toBe(1700000200);
    });

    it("updates/clears fields when full snapshot explicitly provides keys", () => {
        const rich = makeSnap();
        const fullCleared = makeSnap({
            usage: undefined,
            warnings: [],
            artifacts: {},
            options: undefined,
            glossary: undefined,
            updated_at: 1700000300,
        });
        const merged = mergeRichTask(rich, fullCleared);
        expect(merged.usage).toBeUndefined();
        expect(merged.warnings).toEqual([]);
        expect(merged.artifacts).toEqual({});
        expect(merged.options).toBeUndefined();
        expect(merged.glossary).toBeUndefined();
    });

    it("never inherits usage, warnings, or artifacts on terminal -> active rerun", () => {
        const rich = makeSnap({ status: "done" });
        const rerunSparse = {
            task_id: rich.task_id,
            kind: rich.kind,
            status: "queued",
            progress: 0,
            message: "re-queued",
            counters: {},
            error: null,
            published_rev: 0,
            last_seq: 43,
            created_at: rich.created_at,
            updated_at: 1700000400,
        } as TaskSnapshot;
        const merged = mergeRichTask(rich, rerunSparse);
        expect(merged.status).toBe("queued");
        expect(merged.usage).toBeUndefined();
        expect(merged.warnings).toBeUndefined();
        expect(merged.artifacts).toBeUndefined();
        expect(merged.options).toEqual(rich.options);
        expect(merged.glossary).toEqual(rich.glossary);
    });

    it("replaces snapshot cleanly when task_id differs", () => {
        const rich = makeSnap({ task_id: "t_1" });
        const other = makeSnap({
            task_id: "t_2",
            usage: undefined,
            warnings: [],
            artifacts: {},
        });
        const merged = mergeRichTask(rich, other);
        expect(merged.task_id).toBe("t_2");
        expect(merged.usage).toBeUndefined();
    });
});

describe("P0 #18: taskStats formatting, by_stage table, warnings & TaskRow engine badge", () => {
    it("formats integers, compact tokens, throughput, warning tags, and stage order", () => {
        expect(fmtInt(1428391)).toBe("1,428,391");
        expect(fmtCompactTokens(950)).toBe("950");
        expect(fmtCompactTokens(42100)).toBe("42.1k");
        expect(fmtCompactTokens(1428391)).toBe("1.43M");
        expect(fmtThroughput(42.54)).toBe("42.5 tok/s");
        expect(fmtThroughput(182.4)).toBe("182 tok/s");

        expect(parseWarningTag("[mock_translator] placeholder output")).toEqual(
            {
                code: "mock_translator",
                body: "placeholder output",
            },
        );
        expect(parseWarningTag("plain warning")).toEqual({
            code: null,
            body: "plain warning",
        });

        const snap = makeSnap();
        const stats = mergeResultStats(undefined, snap.counters, snap.usage);
        expect(stats?.throughput).toBeCloseTo(428391 / 120, 2);
        const ordered = orderedStageUsage(stats?.byStage);
        expect(ordered.map(([k]) => k)).toEqual(["autogloss", "translate"]);
    });

    it("renders formatted numbers, cacheWrite, throughput, and collapsible by_stage table", () => {
        const snap = makeSnap();
        const stats = mergeResultStats(undefined, snap.counters, snap.usage);
        dispose = render(() => StatsDetails({ stats }), document.body);
        expect(document.body.textContent).toContain("1,428,391");
        expect(document.body.textContent).toContain("12,000");
        expect(document.body.textContent).toContain("tok/s");
        const table = document.body.querySelector(".stage-usage-table");
        expect(table).not.toBeNull();
        expect(table?.querySelectorAll("tbody tr").length).toBe(2);
    });

    it("renders [code] badge pills and auto-collapses warnings with >5 entries", () => {
        const warnings = Array.from(
            { length: 7 },
            (_, i) => `[w${i + 1}] message ${i + 1}`,
        );
        dispose = render(() => WarningsList({ warnings }), document.body);
        expect(document.body.querySelectorAll(".warn-list li").length).toBe(5);
        expect(
            document.body.querySelector(".warn-code")?.textContent?.trim(),
        ).toBe("w1");
        const btn =
            document.body.querySelector<HTMLButtonElement>(".warn-toggle")!;
        expect(btn).not.toBeNull();
        btn.click();
        expect(document.body.querySelectorAll(".warn-list li").length).toBe(7);
    });

    it("renders published_engine badge in TaskRow when present", () => {
        const snap = makeSnap({ published_engine: "hjfy-pdflatex" });
        dispose = render(
            () =>
                TaskRow({
                    task: snap,
                    now: () => Date.now(),
                    acting: () => null,
                    deleting: () => null,
                    cleaning: () => false,
                    retryMenu: () => null,
                    setRetryMenu: vi.fn(),
                    onCancel: vi.fn(),
                    onRetry: vi.fn(),
                    onDelete: vi.fn(),
                }),
            document.body,
        );
        const badge = document.body.querySelector(".task-engine");
        expect(badge?.textContent).toBe("hjfy-pdflatex");
    });
});

describe("P0 #19: PDF view chunk hitContext, retx capability & ?seq=N deep link", () => {
    it("resolves markedContent span seq in PDF view and enables chunk.retx", () => {
        document.body.innerHTML = `
            <div class="pane pane-pdf" data-side="translated">
                <div class="textLayer">
                    <span class="markedContent" id="p1R_mc50007"><span class="leaf">译文段落</span></span>
                </div>
            </div>
        `;
        const leaf = document.body.querySelector(".leaf")!;
        const hit = snapshotHit(leaf, null, {
            caps: { retx: true, linkScheme: true },
        });
        expect(hit.view).toBe("pdf");
        expect(hit.chunk.intSeq).toBe(7);
        expect(hit.chunk.key).toBe("7");

        const reg = registerCommands(new Registry<CmdCtx>());
        const retranslate = vi.fn();
        const cmd = makeCmdCtx(hit, { retranslate });
        const enabledIds = reg.enabled(cmd).map((c) => c.id);
        expect(enabledIds).toContain("chunk.retx");
        expect(enabledIds).toContain("chunk.copyLink");
        void reg.run("chunk.retx", cmd);
        expect(retranslate).toHaveBeenCalledWith(7);
    });

    it("falls back to seqIndex + pdfPos when PDF target has no markedContent wrapper", () => {
        document.body.innerHTML = `
            <div class="pane pane-pdf" data-side="original">
                <div class="page" data-page-number="2"><span class="plain">English text</span></div>
            </div>
        `;
        const idx = buildSeqIndex(
            {
                "12": { o: { page: 2, fraction: 0.3, x: 0.1, x1: 0.9 } },
            },
            "en",
        );
        const target = document.body.querySelector(".plain")!;
        const hit = snapshotHit(target, null, {
            seqIndex: idx,
            pdfPos: { page: 2, fraction: 0.305, x: 0.4 },
            caps: { retx: true },
        });
        expect(hit.chunk.intSeq).toBe(12);
        expect(hit.chunk.key).toBe("12");
    });

    it("resolves ?seq=N deep links in PDF view via seqposMap", () => {
        window.location.hash = "#/reader/t_1?seq=15";
        resetRouterForTest();
        createRoot((d) => {
            dispose = d;
            const fakeStore = {
                taskId: () => "t_1",
                view: () => "pdf",
                mode: () => "split",
                syncing: () => true,
                zoom: () => "page-width",
                active: () => "translated",
                swapped: () => false,
                handles: () => ({}),
                paneVisible: () => true,
                dual: () => null,
                info: () => null,
                task: () => null,
                pageCounts: () => ({ original: 10, translated: 10 }),
                seqposMap: () => ({
                    "15": {
                        o: { page: 3, fraction: 0.2 },
                        t: { page: 4, fraction: 0.45 },
                    },
                }),
                mapper: () => (p: { page: number; fraction: number }) => p,
                setMode: vi.fn(),
                setActive: vi.fn(),
                setSyncing: vi.fn(),
                setZoom: vi.fn(),
            } as unknown as Parameters<typeof createNavController>[0];
            const nav = createNavController(fakeStore);
            expect(nav.deepSeqTarget("translated")).toEqual({
                page: 4,
                fraction: 0.45,
            });
            expect(nav.deepSeqTarget("original")).toEqual({
                page: 3,
                fraction: 0.2,
            });
        });
    });
});

describe("?originalPage evidence links", () => {
    const base = { page: "reader", taskId: "t_1" } as const;
    const at = (page: number, fraction = 0) => ({ page, fraction });
    afterEach(() => {
        vi.useRealTimers();
    });

    it("round-trips with seq/from and drops unsafe pages", () => {
        const to = { ...base, seq: 2, originalPage: 7, from: "t_0" };
        expect(hrefOf(to)).toBe("#/reader/t_1?seq=2&originalPage=7&from=t_0");
        expect(parseHash(hrefOf(to))).toEqual(to);
        for (const bad of ["0", "-1", "1.5", "x", "9007199254740992"])
            expect(parseHash(`#/reader/t_1?originalPage=${bad}`)).toEqual(base);
    });

    it("jumps once per navigation and leaves later mode changes alone", () => {
        vi.useFakeTimers({
            toFake: ["requestAnimationFrame", "cancelAnimationFrame"],
        });
        const to = { ...base, seq: 15, originalPage: 7 };
        window.location.hash = hrefOf(to);
        resetRouterForTest();
        // 未声明的成员返回空函数，不绑定无关实现
        const loose = (known: object, result?: unknown) =>
            new Proxy(known, {
                get: (t, k) => (k in t ? Reflect.get(t, k) : () => result),
            });
        const doc = (pages?: number) => ({
            documents: { original: pages ? { pages } : null },
        });
        const [s, set] = createSignal({
            info: null,
            view: "loading",
            mode: "split",
            active: "translated",
            handles: {},
        });
        const patch = (p: object) => set((prev) => ({ ...prev, ...p }));
        const store = loose({
            taskId: () => "t_1",
            info: () => s().info,
            view: () => s().view,
            mode: () => s().mode,
            active: () => s().active,
            handles: () => s().handles,
            paneVisible: (side: string) => [side, "split"].includes(s().mode),
            pageCounts: () => ({ original: 9, translated: 12 }),
            seqposMap: () => ({}),
            mapper: () => (p: { page: number }, from: string) =>
                at(p.page + 2, from === "original" ? 0.5 : 0),
            setMode: (mode: string) => patch({ mode }),
            setActive: (active: string) => patch({ active }),
        });
        const nav = createRoot((d) => {
            dispose = d;
            return createNavController(
                store as unknown as Parameters<typeof createNavController>[0],
            );
        });

        // info 与 reading 同批次就绪：译文转原文，未就绪窗格各消费一次
        patch({ info: doc(9), view: "pdf", mode: "translated" });
        expect(untrack(s)).toMatchObject({
            mode: "original",
            active: "original",
        });
        expect(nav.consumeOriginalPage("original")).toEqual(at(7));
        expect(nav.consumeOriginalPage("original")).toBeNull();
        expect(nav.consumeOriginalPage("translated")).toEqual(at(9, 0.5));

        // 用户可自由切走；重复点击同页重新定位，split 保留并激活原文
        const jump = vi.fn();
        const handles = { original: loose({ jump }, at(1)) };
        for (const [from, shown] of [
            ["translated", "original"],
            ["split", "split"],
        ]) {
            jump.mockClear();
            patch({ mode: from, active: "translated", handles });
            expect(untrack(s).mode).toBe(from);
            navigate(to);
            expect(untrack(s)).toMatchObject({
                mode: shown,
                active: "original",
            });
            vi.advanceTimersByTime(16);
            expect(jump).not.toHaveBeenCalled();
            vi.advanceTimersByTime(16);
            expect(jump.mock.calls).toEqual([[at(7)]]);
        }

        // 越界、无原文、非 PDF 均不误跳
        for (const bad of [
            { info: doc(6) },
            { info: doc() },
            { info: doc(9), view: "html" },
        ]) {
            patch({ ...bad, mode: "translated" });
            navigate(to);
            expect(untrack(s).mode).toBe("translated");
            expect(nav.consumeOriginalPage("original")).toBeNull();
        }
    });
});

describe("FetchModelsModal search filter and cap guard", () => {
    it("filters models by search query and disables unchecked boxes at maxSelect", () => {
        const state: FetchState = {
            kind: "list",
            models: ["gpt-4o", "gpt-4o-mini", "claude-3.5", "deepseek-chat"],
            checked: new Set(["gpt-4o", "claude-3.5"]),
        };
        const onToggle = vi.fn();
        dispose = render(
            () =>
                FetchModelsModal({
                    state,
                    maxSelect: 2,
                    existingNames: new Set(["deepseek-chat"]),
                    onToggle,
                    onConfirm: vi.fn(),
                    onClose: vi.fn(),
                }),
            document.body,
        );

        // At cap (2/2): unchecked gpt-4o-mini must be disabled; existing deepseek-chat disabled+checked
        const rows = [
            ...document.body.querySelectorAll<HTMLLabelElement>(
                ".ch-pick-item",
            ),
        ];
        expect(rows.length).toBe(4);
        const miniInput = rows[1].querySelector("input")!;
        expect(miniInput.checked).toBe(false);
        expect(miniInput.disabled).toBe(true);
        const existingInput = rows[3].querySelector("input")!;
        expect(existingInput.checked).toBe(true);
        expect(existingInput.disabled).toBe(true);

        // Filter by "gpt"
        const search =
            document.body.querySelector<HTMLInputElement>(".ch-pick-search")!;
        search.value = "gpt";
        search.dispatchEvent(new Event("input", { bubbles: true }));
        expect(document.body.querySelectorAll(".ch-pick-item").length).toBe(2);
    });
});

describe("i18n locale-aware punctuation helpers", () => {
    it("uses ASCII punctuation in en and full-width punctuation in zh", () => {
        expect(colonJoin("Save failed", "timeout", "en")).toBe(
            "Save failed: timeout",
        );
        expect(colonJoin("保存失败", "超时", "zh")).toBe("保存失败：超时");
        expect(labelColon("Active", "en")).toBe("Active: ");
        expect(labelColon("当前生效", "zh")).toBe("当前生效：");
        expect(dashJoin("Test channel", "OpenAI", "en")).toBe(
            "Test channel — OpenAI",
        );
        expect(dashJoin("测试渠道", "OpenAI", "zh")).toBe("测试渠道——OpenAI");
        expect(parenText("Find", "Ctrl+F", "en")).toBe("Find (Ctrl+F)");
        expect(parenText("查找", "Ctrl+F", "zh")).toBe("查找（Ctrl+F）");
        expect(listJoin(["a", "b"], "comma", "en")).toBe("a, b");
        expect(listJoin(["a", "b"], "comma", "zh")).toBe("a、b");
        expect(listJoin(["a", "b"], "semi", "en")).toBe("a; b");
        expect(listJoin(["a", "b"], "semi", "zh")).toBe("a；b");
        expect(bracketTag("Done", "Paper", "en")).toBe("[Done] Paper");
        expect(bracketTag("完成", "Paper", "zh")).toBe("【完成】Paper");
    });
});
