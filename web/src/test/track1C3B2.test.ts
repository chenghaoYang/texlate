// @vitest-environment jsdom
// Track 1C + 3B-2 回归测试：
//  - Icon.tsx 统一线性 SVG 图标（currentColor / aria-hidden）
//  - TaskProgress 千分位 tokens、运行细节警告计数徽标、.warn-code 与 3 点棋盘图例
//  - ReaderShell 加载骨架、splitPct 持久化与 [25, 75] 钳位、分栏条键盘 a11y、done 警告默认折叠

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "solid-js/web";

const mocks = vi.hoisted(() => ({
    tasks: vi.fn(),
    snapshot: vi.fn(),
    reader: vi.fn(),
    files: vi.fn(),
    refsKept: vi.fn(),
    refsLookup: vi.fn(),
    putPosition: vi.fn(),
}));

vi.mock("../api/client", async (importOriginal) => {
    const mod = await importOriginal<typeof import("../api/client")>();
    return {
        ...mod,
        api: {
            ...mod.api,
            tasks: mocks.tasks,
            snapshot: mocks.snapshot,
            reader: mocks.reader,
            files: mocks.files,
            refsKept: mocks.refsKept,
            refsLookup: mocks.refsLookup,
            putPosition: mocks.putPosition,
        },
    };
});

import Icon from "../components/Icon";
import TaskProgress from "../reader/chrome/TaskProgress";
import { foldedBannerLabel } from "../reader/chrome/ResultViews";
import ReaderShell from "../reader/ReaderShell";
import { t } from "../i18n";
import { snap } from "./fakes";

const flush = () => new Promise((r) => setTimeout(r, 15));

let dispose: (() => void) | undefined;

beforeEach(() => {
    document.body.innerHTML = "";
    localStorage.clear();
    sessionStorage.clear();
    mocks.tasks.mockReset().mockResolvedValue([]);
    mocks.snapshot
        .mockReset()
        .mockResolvedValue(snap("t_load", { status: "done" }));
    mocks.reader.mockReset().mockImplementation(() => new Promise(() => {}));
    mocks.files.mockReset().mockResolvedValue({ artifacts: {} });
    mocks.refsKept.mockReset().mockResolvedValue({ kept: {} });
    mocks.refsLookup.mockReset().mockResolvedValue({ meta: {} });
    mocks.putPosition.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
    dispose?.();
    dispose = undefined;
    document.body.innerHTML = "";
    vi.restoreAllMocks();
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
        expect(
            document.querySelector(".progress-grid-meta")?.textContent,
        ).toContain("540/577");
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
});

describe("ReaderShell 骨架、分栏持久化/键盘与 done 警告折叠", () => {
    it("foldedBannerLabel 在 done 含警告时附加条数", () => {
        expect(foldedBannerLabel("done", 3)).toBe(`${t.reader.resultDone} (3)`);
        expect(foldedBannerLabel("partial", 3)).toBe(t.reader.resultPartial);
    });

    it("loading 态渲染阅读器骨架（toolbar + 双栏 shimmer + spinner）", async () => {
        dispose = render(
            () => ReaderShell({ taskId: "t_load" }),
            document.body,
        );
        await vi.waitFor(() => {
            expect(document.body.querySelector(".reader-skel")).not.toBeNull();
        });
        expect(document.body.querySelector(".reader-skel-bar")).not.toBeNull();
        expect(
            document.body.querySelectorAll(".reader-skel-pane"),
        ).toHaveLength(2);
    });

    it("splitPct 读取 localStorage 钳位 [25, 75]，方向键与 Shift 调整并持久化，done 警告默认折叠", async () => {
        localStorage.setItem("texlate.reader.splitPct", "0.95");
        const warnTask = snap("t_done_w", {
            status: "done",
            warnings: ["[latex_warn] warn 1", "[latex_warn] warn 2"],
        });
        mocks.snapshot.mockResolvedValue(warnTask);
        mocks.reader.mockResolvedValue({
            view: "html",
            alignment: { kind: "pages" },
            documents: {},
            reading: { mode: "split", sync: true },
        });
        vi.spyOn(globalThis, "fetch").mockResolvedValue(
            new Response(
                JSON.stringify({
                    chunks: [{ seq: 0, en: "a", zh: "甲", status: "ok" }],
                }),
                { status: 200 },
            ),
        );

        dispose = render(
            () => ReaderShell({ taskId: "t_done_w" }),
            document.body,
        );
        await vi.waitFor(() => {
            expect(document.body.querySelector(".pane-divider")).not.toBeNull();
        });

        // done 含警告默认折叠成单行摘要条，含条数
        const banner = document.body.querySelector(".result-banner");
        expect(banner?.classList.contains("folded")).toBe(true);
        expect(banner?.querySelector(".rb-fold-line")?.textContent).toContain(
            "(2)",
        );

        // 分栏条被钳位在 75%，支持 ArrowLeft / Shift+ArrowLeft
        const divider = document.body.querySelector(
            ".pane-divider",
        ) as HTMLDivElement;
        expect(divider.tabIndex).toBe(0);
        expect(divider.getAttribute("aria-valuemin")).toBe("25");
        expect(divider.getAttribute("aria-valuemax")).toBe("75");
        expect(divider.getAttribute("aria-valuenow")).toBe("75");

        divider.dispatchEvent(
            new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }),
        );
        await flush();
        expect(divider.getAttribute("aria-valuenow")).toBe("73");
        expect(
            Number(localStorage.getItem("texlate.reader.splitPct")),
        ).toBeCloseTo(0.73, 4);

        divider.dispatchEvent(
            new KeyboardEvent("keydown", {
                key: "ArrowLeft",
                shiftKey: true,
                bubbles: true,
            }),
        );
        await flush();
        expect(divider.getAttribute("aria-valuenow")).toBe("68");
    });

    it("partial 终态横幅维持默认展开", async () => {
        mocks.snapshot.mockResolvedValue(
            snap("t_part", {
                status: "partial",
                warnings: ["[chunk_fail] oops"],
            }),
        );
        mocks.reader.mockResolvedValue({
            view: "html",
            alignment: { kind: "pages" },
            documents: {},
            reading: { mode: "split", sync: true },
        });
        vi.spyOn(globalThis, "fetch").mockResolvedValue(
            new Response(
                JSON.stringify({
                    chunks: [{ seq: 0, en: "a", zh: "甲", status: "ok" }],
                }),
                { status: 200 },
            ),
        );

        dispose = render(
            () => ReaderShell({ taskId: "t_part" }),
            document.body,
        );
        await vi.waitFor(() => {
            expect(
                document.body.querySelector(".result-banner"),
            ).not.toBeNull();
        });
        expect(
            document.body
                .querySelector(".result-banner")
                ?.classList.contains("folded"),
        ).toBe(false);
    });
});
