// @vitest-environment jsdom
// Track 1C + 3B-2 回归测试：
//  - Icon.tsx 统一线性 SVG 图标（currentColor / aria-hidden）
//  - Discover 接入 RefTaskChip 实时本地任务态、搜索标题可点外链、坏图占位、高密度 .dense 与本地化 aria-label
//  - TaskProgress 千分位 tokens、运行细节警告计数徽标、.warn-code 与 3 点棋盘图例

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "solid-js/web";

const mocks = vi.hoisted(() => ({
    discoverFeed: vi.fn(),
    discoverSearch: vi.fn(),
    tasks: vi.fn(),
}));

vi.mock("../api/client", async (importOriginal) => {
    const mod = await importOriginal<typeof import("../api/client")>();
    return {
        ...mod,
        api: {
            ...mod.api,
            discoverFeed: mocks.discoverFeed,
            discoverSearch: mocks.discoverSearch,
            tasks: mocks.tasks,
        },
    };
});

import Icon from "../components/Icon";
import Discover from "../pages/Discover";
import TaskProgress from "../reader/chrome/TaskProgress";
import { taskStore } from "../stores/tasks";
import { t } from "../i18n";
import { snap } from "./fakes";

const flush = () => new Promise((r) => setTimeout(r, 15));

let dispose: (() => void) | undefined;

beforeEach(() => {
    document.body.innerHTML = "";
    localStorage.clear();
    sessionStorage.clear();
    mocks.discoverFeed.mockReset().mockResolvedValue({ papers: [] });
    mocks.discoverSearch.mockReset().mockResolvedValue([]);
    mocks.tasks.mockReset().mockResolvedValue([]);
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

describe("Discover 实时任务态与布局", () => {
    it("卡片显示 RefTaskChip 实时态、坏图退回 arXiv ID 占位、高密度标记 dense、本地化 aria-label", async () => {
        mocks.tasks.mockResolvedValue([
            snap("t_done_1", {
                status: "done",
                arxiv_id: "2501.00001",
            }),
        ]);
        await taskStore.refresh();

        mocks.discoverFeed.mockResolvedValue({
            papers: [
                {
                    universal_paper_id: "2501.00001",
                    title: "Translated Paper",
                    image_url: "https://img.test/bad.png",
                    feed_description: "A paper description",
                },
                {
                    universal_paper_id: "2501.00002",
                    title: "Fresh Paper",
                },
            ],
        });

        dispose = render(() => Discover(), document.body);
        await vi.waitFor(() => {
            expect(document.body.querySelectorAll(".ax-card").length).toBe(2);
        });

        // 本地化控件 aria-label（无硬编码 "sort"/"interval"/"−"/"+"）
        const groups = [
            ...document.body.querySelectorAll(".disc-controls [role='group']"),
        ].map((el) => el.getAttribute("aria-label"));
        expect(groups).not.toContain("sort");
        expect(groups).not.toContain("interval");
        expect(groups[0]).toBe(t.discover.sort);
        expect(groups[1]).toBe(t.discover.interval);

        const denBtns = [
            ...document.body.querySelectorAll<HTMLButtonElement>(".ax-den-btn"),
        ];
        expect(denBtns[0]?.getAttribute("aria-label")).toBe(
            `${t.discover.density} −`,
        );
        expect(denBtns[1]?.getAttribute("aria-label")).toBe(
            `${t.discover.density} +`,
        );

        // 已译论文显示打开译文链接，未译论文显示翻译按钮
        const cards = [...document.body.querySelectorAll(".ax-card")];
        const doneChip = cards[0]?.querySelector("a.ref-task-chip.is-done");
        expect(doneChip?.textContent).toContain(t.cite.openZh);
        expect(doneChip?.getAttribute("href")).toContain("#/reader/t_done_1");

        const idleChip = cards[1]?.querySelector("button.ref-task-chip");
        expect(idleChip?.textContent).toContain(t.cite.translate);

        // 缩略图加载失败 → 切换 16:9 arXiv ID 占位框
        const img = cards[0]?.querySelector("img.ax-thumb");
        expect(img).not.toBeNull();
        img?.dispatchEvent(new Event("error"));
        await flush();
        expect(cards[0]?.querySelector("img.ax-thumb")).toBeNull();
        expect(cards[0]?.querySelector(".ax-thumb-ph")?.textContent).toBe(
            "2501.00001",
        );

        // 密度调到 5 → 网格加 .dense 类
        denBtns[1]?.click(); // 3 -> 4
        denBtns[1]?.click(); // 4 -> 5
        await flush();
        expect(
            document.body
                .querySelector(".ax-grid")
                ?.classList.contains("dense"),
        ).toBe(true);
    });

    it("搜索结果标题为可点击 arXiv 外链并带 RefTaskChip", async () => {
        mocks.discoverSearch.mockResolvedValue([
            {
                paperId: "2501.00001",
                title: "Hit Paper",
                snippet: "A snippet",
            },
        ]);
        dispose = render(() => Discover(), document.body);
        const inp = document.body.querySelector(
            ".disc-search",
        ) as HTMLInputElement;
        inp.value = "Hit";
        inp.dispatchEvent(new Event("input", { bubbles: true }));
        await vi.waitFor(
            () => {
                expect(document.body.querySelectorAll(".disc-hit").length).toBe(
                    1,
                );
            },
            { timeout: 1000 },
        );
        const link = document.body.querySelector(
            "a.disc-hit-title",
        ) as HTMLAnchorElement;
        expect(link.getAttribute("href")).toBe(
            "https://arxiv.org/abs/2501.00001",
        );
        expect(link.getAttribute("target")).toBe("_blank");
        expect(link.getAttribute("rel")).toBe("noopener");
        expect(
            document.body.querySelector(".disc-hit .ref-task-chip"),
        ).not.toBeNull();
    });
});

it("发现页优先呈现已有译文，外部搜索失败时仍能直接阅读", async () => {
    mocks.tasks.mockResolvedValue([
        snap("t_local", {
            title: "Local result",
            readable: true,
            last_read_at: 123,
        }),
    ]);
    await taskStore.refresh();
    mocks.discoverSearch.mockRejectedValue(new Error("offline"));
    dispose = render(() => Discover(), document.body);
    const input = document.querySelector<HTMLInputElement>(".disc-search")!;
    input.value = "local result";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(
        document.querySelector(".disc-local")?.getAttribute("href"),
    ).toContain("#/reader/t_local");
    await vi.waitFor(() =>
        expect(document.querySelector(".disc-empty")?.textContent).toBe(
            t.discover.failed,
        ),
    );
    expect(document.querySelector(".disc-local")?.textContent).toContain(
        t.home.resume,
    );
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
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
