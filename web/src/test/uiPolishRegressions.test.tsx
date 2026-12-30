// @vitest-environment jsdom
// Wave 3B P0/P1 回归测试：
//   3. attachInspect setArmed(false) 清除 moveTimer/pend + 回调守卫 armed（消除松键卡死 .insp-hot / cursor）
//   4. PopoverCard createEffect 追踪 props.rect 经 queueMicrotask 重测高度与 dataset.placement
//   5. pdfDestIndex scanPage 原子提交（getTextContent 失败不留半提交重复 destSites）+ abort() 清缓存

import { afterEach, describe, expect, it, vi } from "vitest";
import { createSignal } from "solid-js";
import { render } from "solid-js/web";

import { attachInspect, type InspectHandle } from "../reader/cmd/inspect";
import { PopoverCard, type RectLike } from "../reader/cards/PopoverCard";
import { createPdfDestIndex } from "../reader/pdf/pdfDestIndex";
import type { PdfDocLike } from "../reader/cite/citations";

const IS_MAC = /mac/i.test(
    (navigator as Navigator & { userAgentData?: { platform?: string } })
        .userAgentData?.platform ??
        navigator.platform ??
        "",
);
const ACCEL = IS_MAC ? { metaKey: true } : { ctrlKey: true };

afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
    vi.useRealTimers();
});

// ================================================================ 3: attachInspect

describe("Wave 3B: attachInspect setArmed(false) 清除延迟 hover 定时器", () => {
    it("松开 Cmd/Ctrl 时立即取消 60ms moveTimer/pend，不留卡死 .insp-hot 与 pointer 光标", () => {
        vi.useFakeTimers();
        const root = document.createElement("div");
        root.className = "panes";
        const pane = document.createElement("div");
        pane.className = "pane";
        pane.dataset.side = "original";
        const page = document.createElement("div");
        page.setAttribute("data-page-number", "1");
        const hotSpan = document.createElement("span");
        page.appendChild(hotSpan);
        pane.appendChild(page);
        root.appendChild(pane);
        document.body.appendChild(root);

        let hitEl: Element = page;
        const origEfp = document.elementFromPoint;
        document.elementFromPoint = () => hitEl;

        const handle: InspectHandle = {
            el: pane,
            destHotAt: () => ({ dest: "fig.1", els: [hotSpan] }),
        };

        const ctl = attachInspect({
            rootEl: () => root,
            handleOf: (s) => (s === "original" ? handle : undefined),
            mirror: vi.fn(),
        });

        try {
            // 按下 accel 武装
            document.dispatchEvent(
                new KeyboardEvent("keydown", { key: "Control", ...ACCEL }),
            );
            // 首次 pointermove 触发立即 hoverEval 并启动 60ms 节流窗
            document.dispatchEvent(
                new MouseEvent("pointermove", { clientX: 10, clientY: 10 }),
            );
            expect(hotSpan.classList.contains("insp-hot")).toBe(true);
            expect(pane.style.cursor).toBe("pointer");

            // 节流窗内第二次 pointermove 排入 pend
            hitEl = page;
            document.dispatchEvent(
                new MouseEvent("pointermove", { clientX: 20, clientY: 20 }),
            );

            // 60ms 到期前松开 accel → 立刻清理，并且取消挂起定时器
            document.dispatchEvent(
                new KeyboardEvent("keyup", { key: "Control" }),
            );
            expect(hotSpan.classList.contains("insp-hot")).toBe(false);
            expect(pane.style.cursor).toBe("");

            // 推进 100ms：挂起 pend 绝不能复燃 .insp-hot 或 pointer 光标
            vi.advanceTimersByTime(100);
            expect(hotSpan.classList.contains("insp-hot")).toBe(false);
            expect(pane.style.cursor).toBe("");
        } finally {
            ctl.dispose();
            document.elementFromPoint = origEfp;
        }
    });
});

// ================================================================ 4: PopoverCard

describe("Wave 3B: PopoverCard 响应式追踪 props.rect 重测放置方向", () => {
    it("非 keyed 复用时 props.rect 变化经 queueMicrotask 更新 dataset.placement 与 top", async () => {
        Object.defineProperty(window, "innerWidth", {
            configurable: true,
            value: 1200,
        });
        Object.defineProperty(window, "innerHeight", {
            configurable: true,
            value: 800,
        });

        const [rect, setRect] = createSignal<RectLike>({
            left: 100,
            right: 160,
            top: 30,
            bottom: 50,
        });
        let cardEl!: HTMLDivElement;

        const dispose = render(
            () => (
                <PopoverCard
                    rect={rect()}
                    class="test-pop"
                    ariaLabel="test"
                    ref={(el) => {
                        cardEl = el;
                        Object.defineProperty(el, "offsetHeight", {
                            configurable: true,
                            value: 180,
                        });
                    }}
                >
                    <span>body</span>
                </PopoverCard>
            ),
            document.body,
        );

        try {
            await Promise.resolve();
            expect(cardEl.dataset.placement).toBe("bottom");
            expect(cardEl.style.top).toBe("56px"); // 50 + CARD_GAP(6)

            // 同一挂载实例切换到底部锚点 → 须翻上 (top)
            setRect({ left: 100, right: 160, top: 750, bottom: 770 });
            await Promise.resolve();
            expect(cardEl.dataset.placement).toBe("top");
            expect(cardEl.style.top).toBe("564px"); // 750 - 180 - 6
        } finally {
            dispose();
        }
    });
});

// ================================================================ 5: pdfDestIndex

describe("Wave 3B: pdfDestIndex 原子 scanPage 与 abort 缓存清理", () => {
    it("getTextContent 抛错时不留半提交 destSites；重试成功只记录 1 份且 abort 后清缓存", async () => {
        let failText = true;
        let getPageCalls = 0;
        const doc = {
            getPage: async () => {
                getPageCalls++;
                return {
                    view: [0, 0, 600, 800],
                    getViewport: () => ({ width: 600, height: 800 }),
                    getAnnotations: async () => [
                        { dest: "cite.alpha", rect: [10, 700, 50, 720] },
                    ],
                    getTextContent: async () => {
                        if (failText) throw new Error("transient failure");
                        return { items: [] };
                    },
                };
            },
            getDestination: async () => null,
            getPageIndex: async () => 0,
        } as unknown as PdfDocLike;

        const idx = createPdfDestIndex({
            pdfDoc: () => doc,
            numPages: () => 1,
            currentPage: () => 1,
        });

        // 首次 getTextContent 抛错：destSites 必须为空（未半提交）
        await idx.scanPage(1, { needSeq: true });
        expect(idx.destSites.get("cite.alpha")).toBeUndefined();
        expect(getPageCalls).toBe(1);

        // 重试成功：原子写入 1 份 site，且再次 scanPage(1) 命中 scannedPages 跳过
        failText = false;
        await idx.scanPage(1, { needSeq: true });
        expect(idx.destSites.get("cite.alpha")?.length).toBe(1);
        await idx.scanPage(1, { needSeq: true });
        expect(idx.destSites.get("cite.alpha")?.length).toBe(1);

        // abort 清理 pageObjCache/resolvedSingle 不抛错
        idx.abort();
    });
});
