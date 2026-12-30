// @vitest-environment jsdom
// marked/auto-render 桩掉——管线行为在 htmlPane.test.ts 已覆盖，这里测逻辑。

import { describe, expect, it, vi } from "vitest";

vi.mock("marked", () => ({
    marked: { parse: (s: string) => `<p>${s}</p>` },
}));
vi.mock("katex/contrib/auto-render", () => ({ default: () => {} }));

import { createSignal } from "solid-js";
import HtmlPane from "../reader/panes/HtmlPane";
import { chunkUntranslated } from "../reader/logic/markdown";
import { parseHash } from "../router";
import type { DualChunk } from "../api/client";
import { mountToBody } from "./helpers";

// ---------- chunkUntranslated：徽标判定 ----------

describe("chunkUntranslated —— 未翻译判定", () => {
    it("status != ok 或 zh 为空均视为未翻译", () => {
        expect(chunkUntranslated({ status: "ok", zh: "译" })).toBe(false);
        expect(chunkUntranslated({ status: "fallback_orig", zh: "src" })).toBe(
            true,
        );
        expect(chunkUntranslated({ status: "failed", zh: "" })).toBe(true);
        expect(chunkUntranslated({ status: "pending", zh: "" })).toBe(true);
        expect(chunkUntranslated({ status: "ok", zh: "" })).toBe(true);
        expect(chunkUntranslated({ status: "ok", zh: "   " })).toBe(true);
    });
});

// ---------- parseHash：#/arxiv/{id} 深链 ----------

describe("parseHash —— #/arxiv/{id} 深链", () => {
    it("新/旧式 arxiv id 进 home+arxivId；其余路由不变", () => {
        expect(parseHash("#/arxiv/2501.14787")).toEqual({
            page: "home",
            arxivId: "2501.14787",
        });
        expect(parseHash("#/arxiv/2501.14787v3")).toEqual({
            page: "home",
            arxivId: "2501.14787v3",
        });
        expect(parseHash("#/arxiv/cs/0501001")).toEqual({
            page: "home",
            arxivId: "cs/0501001",
        });
        expect(parseHash("#/reader/t_abc123")).toEqual({
            page: "reader",
            taskId: "t_abc123",
        });
        expect(parseHash("#/tasks")).toEqual({ page: "tasks" });
        expect(parseHash("#/discover")).toEqual({ page: "discover" });
        expect(parseHash("#/settings")).toEqual({ page: "settings" });
        expect(parseHash("#/")).toEqual({ page: "home" });
        expect(parseHash("")).toEqual({ page: "home" });
        // 空 id / 仅前缀不判深链——落裸 home（arxivId 缺席不触发自动提交）
        expect(parseHash("#/arxiv/")).toEqual({ page: "home" });
        // % 不在 id 字符集（[A-Za-z0-9._/-]）——畸形转义到不了
        // decodeURIComponent，整条落裸 home（App.tsx 的 catch 因此是死分支）
        expect(parseHash("#/arxiv/%E0%A4")).toEqual({ page: "home" });
    });
});

// ---------- HtmlPane：徽标 + 单段重译 ----------

describe("HtmlPane —— 未翻译徽标", () => {
    const mount = (side: "original" | "translated", chunks: DualChunk[]) =>
        mountToBody(() =>
            HtmlPane({
                side,
                chunks,
            }),
        );

    it("译文侧：status!=ok 或空 zh 带徽标；ok 段不标；原文侧恒不标", async () => {
        mount("translated", [
            { seq: 0, en: "e0", zh: "译文0", status: "ok" },
            { seq: 1, en: "e1", zh: "e1", status: "fallback_orig" },
            { seq: 2, en: "e2", zh: "", status: "ok" }, // status=ok 但 zh 空 → 标
            { seq: 3, en: "e3", zh: "译文3", status: "ok" }, // ok + zh 有 → 不标
        ]);
        await vi.waitFor(() =>
            expect(document.body.querySelectorAll("[data-chunk]").length).toBe(
                4,
            ),
        );
        const badge = (i: number) =>
            document.body
                .querySelector(`[data-chunk="${i}"]`)
                ?.querySelector(".chunk-badge");
        expect(badge(0)).toBeNull();
        expect(badge(1)).not.toBeNull();
        expect(badge(2)).not.toBeNull();
        expect(badge(3)).toBeNull();
    });

    it("原文侧任何状态都不挂徽标", async () => {
        mount("original", [{ seq: 0, en: "e0", zh: "", status: "failed" }]);
        await vi.waitFor(() =>
            expect(document.body.querySelectorAll("[data-chunk]").length).toBe(
                1,
            ),
        );
        expect(document.body.querySelector(".chunk-badge")).toBeNull();
    });
});

describe("HtmlPane —— 单段重译", () => {
    it("第 577 段交给宿主重译，ok → ok 仍刷新正文和按钮", async () => {
        const [zh, setZh] = createSignal("原译文");
        const [pending, setPending] = createSignal(false);
        const onRetranslate = vi.fn(() => {
            setPending(true);
        });
        mountToBody(() =>
            HtmlPane({
                side: "translated",
                canRetranslate: true,
                onRetranslate,
                isRetxPending: () => pending(),
                get chunks() {
                    return [{ seq: 576, en: "text", zh: zh(), status: "ok" }];
                },
            }),
        );
        const button = () =>
            document.querySelector<HTMLButtonElement>('[data-retx="576"]')!;
        await vi.waitFor(() => expect(button()).toBeTruthy());
        button().click();
        expect(onRetranslate).toHaveBeenCalledWith(576);
        expect(button().disabled).toBe(true);
        setZh("新译文");
        setPending(false);
        expect(button().disabled).toBe(false);
        expect(
            document.querySelector('[data-chunk="576"]')?.textContent,
        ).toContain("新译文");
    });

    it("canRetranslate/onRetranslate 缺席 → 不挂钮（进行中隐藏）", async () => {
        mountToBody(() =>
            HtmlPane({
                side: "translated",
                chunks: [{ seq: 0, en: "e0", zh: "z0" }],
            }),
        );
        await vi.waitFor(() =>
            expect(document.body.querySelectorAll("[data-chunk]").length).toBe(
                1,
            ),
        );
        expect(document.body.querySelector(".chunk-retx")).toBeNull();
    });
});
