// @vitest-environment jsdom
// Track 1C + 3B-2 回归测试：
//  - Icon.tsx 统一线性 SVG 图标（currentColor / aria-hidden）
//  - TaskProgress 千分位 tokens、运行细节警告计数徽标、.warn-code 与 3 点棋盘图例

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "solid-js/web";

import Icon from "../components/Icon";
import ProgressGrid from "../components/ProgressGrid";
import TaskProgress from "../reader/chrome/TaskProgress";
import { t } from "../i18n";
import { snap } from "./fakes";

let dispose: (() => void) | undefined;

beforeEach(() => {
    document.body.innerHTML = "";
});

afterEach(() => {
    dispose?.();
    dispose = undefined;
    document.body.innerHTML = "";
});

describe("Icon 共享 SVG 图标", () => {
    const draw = (props: Parameters<typeof Icon>[0]) => {
        dispose?.();
        dispose = render(() => Icon(props), document.body);
        return document.body.querySelector("svg.tx-icon")!;
    };

    it("缺省 14px，跟随文字颜色，对读屏隐藏", () => {
        const svg = draw({ name: "retry" });
        expect(svg.getAttribute("width")).toBe("14");
        expect(svg.getAttribute("fill")).toBe("currentColor");
        expect(svg.getAttribute("aria-hidden")).toBe("true");
    });

    it("小尺寸用粗线，大尺寸用常规线，选中态可指定实心", () => {
        const shape = (props: Parameters<typeof Icon>[0]) =>
            draw(props).querySelector("path")!.getAttribute("d");
        const small = shape({ name: "bookmark" });
        const large = shape({ name: "bookmark", size: 18 });
        const filled = shape({ name: "bookmark", size: 18, weight: "fill" });
        expect(new Set([small, large, filled]).size).toBe(3);
        expect(shape({ name: "bookmark", weight: "regular" })).toBe(large);
    });
});

describe("TaskProgress 细节与图例", () => {
    it("降级后显示快照计数，仍能从第 577 格定位最后的失败日志", () => {
        const chunkItems = Array.from({ length: 577 }, (_, seq) => ({
            seq,
            status: seq === 576 ? ("failed" as const) : ("pending" as const),
        }));
        dispose = render(
            () =>
                TaskProgress({
                    title: "Demo",
                    task: snap("t_poll", {
                        status: "translating",
                        counters: { done: 540, total: 577, failed: 1 },
                    }),
                    live: {
                        transport: "polling",
                        chunk: {
                            done: 501,
                            total: 577,
                            cached: 0,
                            failed: 1,
                            items: [],
                        },
                        chunkItems,
                        stages: [],
                        logs: [{ line: "seq=576 failed" }],
                        warnings: [],
                    },
                    onCancel: () => {},
                }),
            document.body,
        );
        expect(document.querySelector(".stat-strip")?.textContent).toContain(
            "540/577",
        );
        expect(document.querySelector(".progress-grid-meta")).toBeNull();
        const line = document.querySelector<HTMLElement>(".log-line")!;
        line.scrollIntoView = vi.fn();
        document
            .querySelector<HTMLElement>('.progress-grid [data-seq="576"]')!
            .click();
        expect(
            document.querySelector<HTMLDetailsElement>(".log-drawer")!.open,
        ).toBe(true);
        expect(line.classList.contains("hit")).toBe(true);
    });

    it("Tokens 千分位、运行细节警告徽标、.warn-code 与 3 点图例", () => {
        dispose = render(
            () =>
                TaskProgress({
                    title: "Demo",
                    task: snap("t_prog", {
                        status: "translating",
                        progress: 50,
                        counters: {
                            done: 4,
                            total: 10,
                            cached: 1,
                            failed: 1,
                            tokens: 123456,
                        },
                    }),
                    live: {
                        transport: "live",
                        chunk: {
                            done: 4,
                            total: 10,
                            cached: 1,
                            failed: 1,
                            items: [],
                        },
                        chunkItems: [],
                        stages: [],
                        logs: [],
                        warnings: [
                            { code: "latex_warn", message: "missing font" },
                            { code: "", message: "[fallback] used raw" },
                        ],
                    },
                    onCancel: () => {},
                }),
            document.body,
        );

        expect(document.body.textContent).toContain("123,456");
        expect(
            document.body.querySelector(".tp-details-warn-badge")?.textContent,
        ).toBe("2");
        const codes = [
            ...document.body.querySelectorAll(".warn-list .warn-code"),
        ].map((el) => el.textContent);
        expect(codes).toEqual(["latex_warn", "fallback"]);
        expect(
            document.body.querySelectorAll(".tp-grid-legend .lg-dot"),
        ).toHaveLength(3);
    });

    it("实时 In/Out 与前缀缓存统计，复用段为 0 时隐藏、>0 时显示，且回落至 task.usage", () => {
        const statsText = () =>
            [...document.body.querySelectorAll(".stat-strip .stat")].map(
                (el) =>
                    `${el.querySelector("dt")?.textContent}:${el.querySelector("dd")?.textContent}`,
            );

        // 实时 chunk 带 token 拆分且 cached === 0 → 隐藏复用段，显示输入/输出与前缀缓存
        dispose = render(
            () =>
                TaskProgress({
                    title: "Demo",
                    task: snap("t_live_tok", {
                        status: "translating",
                        counters: {
                            done: 4,
                            total: 10,
                            cached: 0,
                            failed: 0,
                            tokens: 12000,
                        },
                    }),
                    live: {
                        transport: "live",
                        chunk: {
                            done: 4,
                            total: 10,
                            cached: 0,
                            failed: 0,
                            items: [],
                            prompt_tokens: 10000,
                            completion_tokens: 2000,
                            cached_tokens: 6000,
                        },
                        chunkItems: [],
                        stages: [],
                        logs: [],
                        warnings: [],
                    },
                    onCancel: () => {},
                }),
            document.body,
        );
        const rows = statsText();
        expect(rows).not.toContainEqual(
            expect.stringContaining(`${t.progress.cached}:`),
        );
        expect(rows).toContain(`${t.progress.tokensIo}:10.0k / 2.00k`);
        expect(rows).toContain(`${t.progress.promptCache}:60%`);
        const titles = [
            ...document.body.querySelectorAll<HTMLElement>(".stat-strip dd"),
        ].map((el) => el.title);
        expect(titles).toContain(
            t.progress.tokensIoTitle
                .replace("{in}", "10,000")
                .replace("{out}", "2,000")
                .replace("{total}", "12,000"),
        );
        expect(titles).toContain(
            t.progress.promptCacheTitle
                .replace("{cached}", "6,000")
                .replace("{prompt}", "10,000"),
        );
        expect(document.querySelector(".progress-grid-meta")).toBeNull();
        dispose();

        // polling 降级：stale live.chunk 落后于 counters.tokens → 回退总 Tokens；
        // 更鲜的 task.usage 胜出；cached_tokens > prompt_tokens 钳位至 100%
        dispose = render(
            () =>
                TaskProgress({
                    title: "Demo",
                    task: snap("t_poll_stale", {
                        status: "translating",
                        counters: {
                            done: 8,
                            total: 10,
                            cached: 0,
                            failed: 0,
                            tokens: 25000,
                        },
                    }),
                    live: {
                        transport: "polling",
                        chunk: {
                            done: 4,
                            total: 10,
                            cached: 0,
                            failed: 0,
                            items: [],
                            prompt_tokens: 10000,
                            completion_tokens: 2000,
                            cached_tokens: 15000,
                        },
                        chunkItems: [],
                        stages: [],
                        logs: [],
                        warnings: [],
                    },
                    onCancel: () => {},
                }),
            document.body,
        );
        expect(statsText()).toContain(`${t.progress.tokens}:25,000`);
        expect(statsText()).not.toContainEqual(
            expect.stringContaining(`${t.progress.promptCache}:`),
        );
        dispose();

        dispose = render(
            () =>
                TaskProgress({
                    title: "Demo",
                    task: snap("t_poll_usage", {
                        status: "compiling",
                        counters: {
                            done: 10,
                            total: 10,
                            cached: 0,
                            failed: 0,
                            tokens: 25000,
                        },
                        usage: {
                            model: "m",
                            calls: 4,
                            prompt_tokens: 20000,
                            completion_tokens: 5000,
                            cached_tokens: 24000,
                            cache_write_tokens: 0,
                            reasoning_tokens: 0,
                            truncated_calls: 0,
                            latency_s: 2,
                            by_stage: {},
                        },
                    }),
                    live: {
                        transport: "polling",
                        chunk: {
                            done: 4,
                            total: 10,
                            cached: 0,
                            failed: 0,
                            items: [],
                            prompt_tokens: 10000,
                            completion_tokens: 2000,
                            cached_tokens: 3000,
                        },
                        chunkItems: [],
                        stages: [],
                        logs: [],
                        warnings: [],
                    },
                    onCancel: () => {},
                }),
            document.body,
        );
        expect(statsText()).toContain(`${t.progress.tokensIo}:20.0k / 5.00k`);
        expect(statsText()).toContain(`${t.progress.promptCache}:100%`);
        dispose();

        // chunk 无 token 拆分 → 回落 task.usage；cached > 0 → 显示复用段
        dispose = render(
            () =>
                TaskProgress({
                    title: "Demo",
                    task: snap("t_usage_fb", {
                        status: "translating",
                        counters: {
                            done: 5,
                            total: 10,
                            cached: 2,
                            failed: 0,
                        },
                        usage: {
                            model: "m",
                            calls: 2,
                            prompt_tokens: 4000,
                            completion_tokens: 1000,
                            cached_tokens: 1000,
                            cache_write_tokens: 0,
                            reasoning_tokens: 0,
                            truncated_calls: 0,
                            latency_s: 1,
                            by_stage: {},
                        },
                    }),
                    live: {
                        transport: "polling",
                        chunk: {
                            done: 5,
                            total: 10,
                            cached: 2,
                            failed: 0,
                            items: [],
                        },
                        chunkItems: [],
                        stages: [],
                        logs: [],
                        warnings: [],
                    },
                    onCancel: () => {},
                }),
            document.body,
        );
        const fbRows = statsText();
        expect(fbRows).toContain(`${t.progress.cached}:2`);
        expect(fbRows).toContain(`${t.progress.tokensIo}:4.00k / 1.00k`);
        expect(fbRows).toContain(`${t.progress.promptCache}:25%`);
    });

    it("独立 ProgressGrid 保留 meta 行且复用段为 0 时隐藏", () => {
        dispose = render(
            () => ProgressGrid({ total: 4, done: 2, cached: 0, failed: 0 }),
            document.body,
        );
        const metaZero = document.querySelector(".progress-grid-meta");
        expect(metaZero?.textContent).toContain(`${t.progress.doneChunks} 2/4`);
        expect(metaZero?.textContent).not.toContain(t.progress.cached);
        dispose();

        dispose = render(
            () => ProgressGrid({ total: 4, done: 2, cached: 1, failed: 0 }),
            document.body,
        );
        const metaHit = document.querySelector(".progress-grid-meta");
        expect(metaHit?.textContent).toContain(`${t.progress.cached} 1`);
    });
});
