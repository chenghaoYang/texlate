// @vitest-environment jsdom
// Track 3 前端像素级 UI 抛光回归测试：
// - PopoverCard 视口顶边钳位 top >= 8 + ResizeObserver 撑高后自动重排与卸载断开
// - 样式契约断言（reader / cite / panes / tasklist / progress / select）

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "solid-js/web";

import { cardPlacement, PopoverCard } from "../reader/cards/PopoverCard";

let dispose: (() => void) | undefined;

const readCss = (name: string) =>
    readFileSync(resolve(process.cwd(), "src/styles", name), "utf8");

afterEach(() => {
    dispose?.();
    dispose = undefined;
    document.body.innerHTML = "";
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("Track 3: PopoverCard 视口钳位与 ResizeObserver", () => {
    it("cardPlacement 在超高卡片与极矮视口下始终钳位 top >= 8", () => {
        const p = cardPlacement(
            { left: 40, right: 120, top: 200, bottom: 220 },
            600,
            1000,
            400,
        );
        expect(p.top).toBe(8);
        expect(p.left).toBeGreaterThanOrEqual(8);
    });

    it("PopoverCard 挂载后挂接 ResizeObserver，异步撑高时重算放置并钳位 top >= 8，卸载时断开", async () => {
        Object.defineProperty(window, "innerWidth", {
            configurable: true,
            value: 1000,
        });
        Object.defineProperty(window, "innerHeight", {
            configurable: true,
            value: 500,
        });

        const callbacks: ResizeObserverCallback[] = [];
        const observed: Element[] = [];
        const disconnect = vi.fn();
        class FakeResizeObserver {
            constructor(cb: ResizeObserverCallback) {
                callbacks.push(cb);
            }
            observe(target: Element) {
                observed.push(target);
            }
            unobserve() {}
            disconnect() {
                disconnect();
            }
        }
        vi.stubGlobal("ResizeObserver", FakeResizeObserver);

        let cardH = 120;
        let cardEl!: HTMLDivElement;

        dispose = render(
            () => (
                <PopoverCard
                    rect={{ left: 100, right: 180, top: 300, bottom: 320 }}
                    class="cite-card"
                    ariaLabel="test-popover"
                    ref={(el) => {
                        cardEl = el;
                        Object.defineProperty(el, "offsetHeight", {
                            configurable: true,
                            get: () => cardH,
                        });
                    }}
                >
                    <span>content</span>
                </PopoverCard>
            ),
            document.body,
        );

        await Promise.resolve();
        expect(observed).toContain(cardEl);
        expect(cardEl.dataset.placement).toBe("bottom");
        expect(cardEl.style.top).toBe("326px");

        // 异步元信息把卡片撑高到 600px（大于 500px 视口）→ 钳位 top = 8px
        cardH = 600;
        expect(callbacks.length).toBeGreaterThan(0);
        callbacks[callbacks.length - 1]!([], {} as ResizeObserver);
        expect(parseFloat(cardEl.style.top)).toBeGreaterThanOrEqual(8);
        expect(cardEl.style.top).toBe("8px");

        dispose();
        dispose = undefined;
        expect(disconnect).toHaveBeenCalledTimes(1);
    });
});

describe("Track 3: CSS 响应式与防裁切契约", () => {
    it("各样式表包含关键防溢出与窄屏适配规则", () => {
        const cite = readCss("cite.css");
        expect(cite).toMatch(/\.cite-card-foot\s*\{[^}]*flex-wrap:\s*wrap/s);

        const panes = readCss("panes.css");
        expect(panes).toContain("max-width: calc(100% - 24px)");
        expect(panes).toContain("flex: 1 1 110px");
        expect(panes).not.toContain("width: min(170px, 100%)");

        const progress = readCss("progress.css");
        expect(progress).toContain("@media (max-width: 680px)");

        const select = readCss("select.css");
        expect(select).toContain("gap: 4px");
    });
});
