// @vitest-environment jsdom
// 查找条：
// - 只有文档可查时：eventBus 订阅 / 250ms 防抖派发 / Enter→again / 选项即时派发 / ✕ 关闭
// - 有译块时：渲染 P.{page} + 片段列表 / 计数 `1 / N` / Enter 循环跳转 / 点击跳转 / 选项同样管用
// - 拼音没选定之前不查；Escape 交由统一 EscStack 处理
// - setPdfFindScrollSuppressed 只标字时不让 pdf.js 滚动和翻页，之后恢复

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createComponent, createSignal } from "solid-js";
import { render } from "solid-js/web";
import type { DualChunk } from "../api/client";
import FindBar, {
    highlightPdf,
    setPdfFindScrollSuppressed,
    type EventBusLike,
    type FindQuerySeed,
} from "../reader/panes/FindBar";

interface Bus {
    dispatch: ReturnType<typeof vi.fn>;
    on: ReturnType<typeof vi.fn>;
    off: ReturnType<typeof vi.fn>;
}

let dispose: (() => void) | undefined;
let bus: Bus;

const busOf = () => bus as unknown as EventBusLike;
const input = () => document.body.querySelector<HTMLInputElement>(".fb-input")!;

const type = (v: string) => {
    const el = input();
    el.value = v;
    el.dispatchEvent(new Event("input", { bubbles: true }));
};

const mount = (
    extra: Partial<Parameters<typeof FindBar>[0]> = {},
    onClose = vi.fn(),
) => {
    dispose = render(
        () => FindBar({ eventBus: busOf, open: true, onClose, ...extra }),
        document.body,
    );
    return onClose;
};

beforeEach(() => {
    bus = { dispatch: vi.fn(), on: vi.fn(), off: vi.fn() };
});

afterEach(() => {
    dispose?.();
    dispose = undefined;
    document.body.innerHTML = "";
    vi.useRealTimers();
});

describe("FindBar (PDF fallback mode)", () => {
    it("挂载即订阅 updatefindmatchescount / updatefindcontrolstate", () => {
        mount();
        const chans = bus.on.mock.calls.map((c) => c[0]);
        expect(chans).toContain("updatefindmatchescount");
        expect(chans).toContain("updatefindcontrolstate");
    });

    it("输入走 250ms 防抖，合并派发完整 find 载荷", async () => {
        vi.useFakeTimers();
        mount();
        type("atten");
        type("attention");
        await vi.advanceTimersByTimeAsync(249);
        expect(bus.dispatch).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        expect(bus.dispatch).toHaveBeenCalledTimes(1);
        const [ev, payload] = bus.dispatch.mock.calls[0];
        expect(ev).toBe("find");
        expect(payload.type).toBeUndefined();
        expect(payload).toMatchObject({
            query: "attention",
            phraseSearch: true,
            caseSensitive: false,
            entireWord: false,
            highlightAll: true,
            matchDiacritics: false,
            findPrevious: false,
        });
    });

    it("Enter 即时派发 again；Shift+Enter 带 findPrevious", () => {
        mount();
        type("x");
        input().dispatchEvent(
            new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
        );
        expect(bus.dispatch).toHaveBeenCalledTimes(1);
        expect(bus.dispatch.mock.calls[0][1]).toMatchObject({
            type: "again",
            findPrevious: false,
        });
        input().dispatchEvent(
            new KeyboardEvent("keydown", {
                key: "Enter",
                shiftKey: true,
                bubbles: true,
            }),
        );
        expect(bus.dispatch).toHaveBeenCalledTimes(2);
        expect(bus.dispatch.mock.calls[1][1]).toMatchObject({
            type: "again",
            findPrevious: true,
        });
    });

    it("用回车选定拼音候选词时，不跳到下一处", () => {
        mount();
        type("zhuyi");
        const enter = (more: object) =>
            input().dispatchEvent(
                new KeyboardEvent("keydown", {
                    key: "Enter",
                    bubbles: true,
                    ...more,
                }),
            );
        enter({ isComposing: true });
        enter({ keyCode: 229 });
        expect(bus.dispatch).not.toHaveBeenCalled();
        enter({});
        expect(bus.dispatch).toHaveBeenCalledTimes(1);
    });

    it("选项变更即时派发——highlightallchange 携带新 hlAll 态", () => {
        mount();
        document.body
            .querySelectorAll<HTMLInputElement>(
                ".fb-opts input[type=checkbox]",
            )[0]
            .click(); // highlightAll: true → false
        expect(bus.dispatch).toHaveBeenCalledTimes(1);
        expect(bus.dispatch.mock.calls[0][1]).toMatchObject({
            type: "highlightallchange",
            highlightAll: false,
        });
    });

    it("拼音还没选定时不拿它去查，选定之后只查一次", async () => {
        vi.useFakeTimers();
        mount();
        const el = input();
        const compose = (value: string) => {
            el.value = value;
            el.dispatchEvent(
                new InputEvent("input", { bubbles: true, isComposing: true }),
            );
        };
        el.dispatchEvent(new CompositionEvent("compositionstart"));
        for (const half of ["z", "zhu", "zhu yi"]) compose(half);
        await vi.advanceTimersByTimeAsync(1000);
        expect(bus.dispatch).not.toHaveBeenCalled();
        compose("注意");
        el.dispatchEvent(
            new CompositionEvent("compositionend", { bubbles: true }),
        );
        await vi.advanceTimersByTimeAsync(250);
        expect(bus.dispatch).toHaveBeenCalledTimes(1);
        expect(bus.dispatch.mock.calls[0][1]).toMatchObject({ query: "注意" });
    });

    it("选中文字打开时马上查，不等防抖；同一个词再来一次也算新的", () => {
        const [querySeed, seed] = createSignal<FindQuerySeed>();
        const [open, setOpen] = createSignal(false);
        dispose = render(
            () =>
                createComponent(FindBar, {
                    eventBus: busOf,
                    get open() {
                        return open();
                    },
                    get querySeed() {
                        return querySeed();
                    },
                    onClose: vi.fn(),
                }),
            document.body,
        );
        seed({ text: "attention", seq: 1 });
        expect(bus.dispatch).not.toHaveBeenCalled();
        setOpen(true);
        expect(input().value).toBe("attention");
        expect(bus.dispatch).toHaveBeenCalledTimes(1);
        seed({ text: "attention", seq: 2 });
        expect(bus.dispatch).toHaveBeenCalledTimes(2);
        expect(bus.dispatch.mock.lastCall![1]).toMatchObject({
            type: undefined,
            query: "attention",
        });
    });

    it("眼前的语言里没有、是在另一种语言里找到的，说一声", () => {
        mount();
        const tell = bus.on.mock.calls.find(
            ([event]) => event === "updatefindcontrolstate",
        )![1];
        const note = () => document.body.querySelector(".fb-note");
        tell({ state: 0, matchesCount: { current: 1, total: 2 } });
        expect(note()).toBeNull();
        tell({
            state: 0,
            matchesCount: { current: 1, total: 2 },
            elsewhere: "original",
        });
        expect(note()?.textContent).toBeTruthy();
    });

    it("Escape 不由 FindBar 局部截断，放行交统一 EscStack 按优先级塌层", () => {
        const onClose = mount();
        const docSpy = vi.fn();
        document.addEventListener("keydown", docSpy);
        try {
            input().dispatchEvent(
                new KeyboardEvent("keydown", {
                    key: "Escape",
                    bubbles: true,
                }),
            );
        } finally {
            document.removeEventListener("keydown", docSpy);
        }
        expect(onClose).not.toHaveBeenCalled();
        expect(docSpy).toHaveBeenCalledTimes(1);
    });

    it("✕ 关闭钮 → findbarclose+onClose", () => {
        const onClose = mount();
        // .fb-row 三钮序：↑ prev / ↓ next / ✕ close
        document.body.querySelectorAll<HTMLButtonElement>(".fb-btn")[2].click();
        expect(bus.dispatch).toHaveBeenCalledWith("findbarclose", {});
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});

describe("FindBar (bilingual mode)", () => {
    const chunks: DualChunk[] = [
        {
            seq: 1,
            en: "Nesterov momentum accelerates optimization.",
            zh: "涅斯捷罗夫动量加速优化。",
            status: "ok",
        },
        {
            seq: 3,
            en: "Second Nesterov occurrence here.",
            zh: "强化学习方法也采用该技术。",
            status: "ok",
        },
    ];
    const seqpos = {
        "1": { o: { page: 1, fraction: 0.2 }, t: { page: 2, fraction: 0.1 } },
        "3": { o: { page: 4, fraction: 0.5 }, t: { page: 5, fraction: 0.3 } },
    };

    it("renders P.{page} list with underlined match, counter, and jumps on Enter/Shift+Enter/click", () => {
        const onJumpMatch = vi.fn();
        mount({ chunks, seqpos, activeSide: "translated", onJumpMatch });
        type("Nesterov");

        expect(document.body.querySelector(".fb-count")?.textContent).toBe(
            "1 / 2",
        );
        const rows =
            document.body.querySelectorAll<HTMLButtonElement>(".fb-hit-row");
        expect(rows).toHaveLength(2);
        expect(rows[0]!.querySelector(".fb-hit-page")?.textContent).toBe("P.2");
        expect(rows[0]!.querySelector("mark.fb-hit-mark")?.textContent).toBe(
            "Nesterov",
        );
        expect(rows[1]!.querySelector(".fb-hit-page")?.textContent).toBe("P.5");

        // First Enter jumps to match 0, second Enter advances to match 1
        input().dispatchEvent(
            new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
        );
        expect(onJumpMatch).toHaveBeenNthCalledWith(
            1,
            expect.objectContaining({ seq: 1, page: 2, side: "en" }),
            "Nesterov",
        );
        input().dispatchEvent(
            new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
        );
        expect(onJumpMatch).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({ seq: 3, page: 5, side: "en" }),
            "Nesterov",
        );
        expect(document.body.querySelector(".fb-count")?.textContent).toBe(
            "2 / 2",
        );

        // Shift+Enter steps back to match 0
        input().dispatchEvent(
            new KeyboardEvent("keydown", {
                key: "Enter",
                shiftKey: true,
                bubbles: true,
            }),
        );
        expect(onJumpMatch).toHaveBeenNthCalledWith(
            3,
            expect.objectContaining({ seq: 1, page: 2 }),
            "Nesterov",
        );

        // Clicking second row jumps directly to it
        rows[1]!.click();
        expect(onJumpMatch).toHaveBeenNthCalledWith(
            4,
            expect.objectContaining({ seq: 3, page: 5 }),
            "Nesterov",
        );
    });

    const check = (at: number) =>
        [
            ...document.body.querySelectorAll<HTMLInputElement>(
                ".fb-opts input[type=checkbox]",
            ),
        ][at].click();
    const enter = () =>
        input().dispatchEvent(
            new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
        );
    const count = () => document.body.querySelector(".fb-count")?.textContent;

    it("大小写和全词的选项在译块里同样管用，标出来的也按它", () => {
        const onHighlightPdf = vi.fn();
        mount({ chunks, activeSide: "original", onHighlightPdf });
        type("nesterov");
        expect(count()).toBe("1 / 2");
        check(1);
        expect(count()).toBe("");
        expect(onHighlightPdf).toHaveBeenLastCalledWith("nesterov", {
            caseSensitive: true,
            entireWord: false,
            matchDiacritics: false,
            highlightAll: true,
        });
        check(1);
        type("accelerate");
        expect(count()).toBe("1 / 1");
        check(2);
        expect(document.body.querySelector(".fb-hit-row")).toBeNull();
    });

    it("打完字马上回车：先标出命中处再跳，之后不再补标一次", async () => {
        vi.useFakeTimers();
        const order: string[] = [];
        mount({
            chunks,
            onHighlightPdf: (query) => order.push(`mark ${query}`),
            onJumpMatch: ({ seq }) => order.push(`jump ${seq}`),
        });
        type("nesterov");
        enter();
        await vi.advanceTimersByTimeAsync(1000);
        expect(order).toEqual(["mark nesterov", "jump 1"]);
    });

    it("译块里没有的交给文档去找：头一次停在第一处，接着才是下一处", () => {
        const onBeforeFallbackFind = vi.fn();
        const onJumpMatch = vi.fn();
        mount({ chunks, onBeforeFallbackFind, onJumpMatch });
        type("figure label");
        enter();
        enter();
        const types = bus.dispatch.mock.calls.map(([, find]) => find.type);
        expect(types).toEqual([undefined, "again"]);
        expect(onBeforeFallbackFind).toHaveBeenCalledTimes(2);
        expect(onJumpMatch).not.toHaveBeenCalled();
    });

    it("命中很多段时一次只画一部分，仍能一直往后走", () => {
        const many = Array.from({ length: 230 }, (_, seq) => ({
            seq,
            en: `Token ${seq}`,
            zh: "",
        }));
        const onJumpMatch = vi.fn();
        mount({ chunks: many, onJumpMatch });
        type("token");
        const rows = () =>
            document.body.querySelectorAll<HTMLButtonElement>(".fb-hit-row");
        expect(count()).toBe("1 / 230");
        expect(rows()).toHaveLength(100);
        rows()[99].click();
        enter();
        expect(onJumpMatch.mock.lastCall![0].seq).toBe(100);
        expect(count()).toBe("101 / 230");
        expect(
            document.body.querySelector(".fb-hit-row.active")?.textContent,
        ).toContain("Token 100");
    });

    it("对照文件晚到时，已经打好的词补查一遍，两栏都标上", () => {
        const [late, arrive] = createSignal<DualChunk[]>([]);
        const onHighlightPdf = vi.fn();
        dispose = render(
            () =>
                createComponent(FindBar, {
                    eventBus: busOf,
                    open: true,
                    get chunks() {
                        return late();
                    },
                    onHighlightPdf,
                    onClose: vi.fn(),
                }),
            document.body,
        );
        type("nesterov");
        enter();
        expect(bus.dispatch.mock.lastCall![1]).toMatchObject({ type: "again" });
        expect(onHighlightPdf).not.toHaveBeenCalled();
        arrive(chunks);
        expect(count()).toBe("1 / 2");
        expect(onHighlightPdf.mock.lastCall![0]).toBe("nesterov");
    });

    it("怎样关上都撤掉两栏里的标记", () => {
        const [open, setOpen] = createSignal(true);
        const onHighlightPdf = vi.fn();
        dispose = render(
            () =>
                createComponent(FindBar, {
                    eventBus: busOf,
                    get open() {
                        return open();
                    },
                    chunks,
                    onHighlightPdf,
                    onClose: () => setOpen(false),
                }),
            document.body,
        );
        type("nesterov");
        onHighlightPdf.mockClear();
        setOpen(false); // Esc 从外面关
        expect(onHighlightPdf.mock.calls.map(([query]) => query)).toEqual([""]);
        setOpen(true);
        expect(onHighlightPdf.mock.lastCall![0]).toBe("nesterov");
        dispose!();
        dispose = undefined;
        expect(onHighlightPdf.mock.lastCall![0]).toBe("");
    });
});

describe("highlightPdf", () => {
    it("标出命中的字但不让它滚走，词空了就撤掉并恢复滚动", () => {
        const scroll = vi.fn();
        const pdf = {
            eventBus: busOf(),
            findController: { scrollMatchIntoView: scroll },
        };
        const options = {
            caseSensitive: true,
            entireWord: false,
            matchDiacritics: false,
            highlightAll: true,
        };
        highlightPdf(pdf, "loss", options);
        expect(bus.dispatch).toHaveBeenLastCalledWith(
            "find",
            expect.objectContaining({ query: "loss", ...options }),
        );
        pdf.findController.scrollMatchIntoView();
        expect(scroll).not.toHaveBeenCalled();
        highlightPdf(pdf, "", options);
        expect(bus.dispatch).toHaveBeenLastCalledWith("findbarclose", {});
        pdf.findController.scrollMatchIntoView();
        expect(scroll).toHaveBeenCalledOnce();
    });
});

describe("setPdfFindScrollSuppressed", () => {
    it("temporarily suppresses scrollMatchIntoView and restores original", () => {
        const orig = vi.fn();
        const fc = { scrollMatchIntoView: orig };
        setPdfFindScrollSuppressed(fc, true);
        fc.scrollMatchIntoView();
        expect(orig).not.toHaveBeenCalled();

        setPdfFindScrollSuppressed(fc, false);
        fc.scrollMatchIntoView();
        expect(orig).toHaveBeenCalledTimes(1);
    });

    it("只标字的时候，pdf.js 找到了别的页也不翻过去；轮到它找时照常翻", async () => {
        // 应用里用的那一版要新近的浏览器，Node 还没有它要的几个方法
        await import("pdfjs-dist/legacy/build/pdf.mjs");
        const viewer = await import("pdfjs-dist/legacy/web/pdf_viewer.mjs");
        const eventBus = new viewer.EventBus();
        const turned: number[] = [];
        const links = {
            pagesCount: 3,
            get page() {
                return turned.at(-1) ?? 3;
            },
            set page(n) {
                turned.push(n);
            },
        };
        const findController = new viewer.PDFFindController({
            eventBus,
            linkService: links as never,
        });
        const text = (n: number) => (n === 1 ? "throughput" : "other");
        findController.setDocument({
            getPage: async (n: number) => ({
                getTextContent: async () => ({ items: [{ str: text(n) }] }),
            }),
        } as never);
        const found = vi.fn();
        eventBus.on("updatefindcontrolstate", ({ state }: { state: number }) =>
            found(state),
        );
        const options = {
            highlightAll: true,
            caseSensitive: false,
            entireWord: false,
            matchDiacritics: false,
        };

        highlightPdf({ eventBus, findController }, "throughput", options);
        await vi.waitFor(() =>
            expect(findController.selected?.pageIdx).toBe(0),
        );
        expect(turned).toEqual([]);

        setPdfFindScrollSuppressed(findController, false);
        eventBus.dispatch("find", {
            type: "again",
            query: "throughput",
            phraseSearch: true,
            findPrevious: false,
            ...options,
        });
        await vi.waitFor(() => expect(turned).toEqual([1]));
    });
});
