// @vitest-environment jsdom
// Track 1C + 3B-2 回归测试：
//  - Icon.tsx 统一线性 SVG 图标（currentColor / aria-hidden）
//  - TaskProgress 千分位 tokens、运行细节警告计数徽标、.warn-code 与 3 点棋盘图例

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "solid-js/web";

import Icon from "../components/Icon";
import TaskProgress from "../reader/chrome/TaskProgress";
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
