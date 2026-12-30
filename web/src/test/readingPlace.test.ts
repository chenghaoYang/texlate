// @vitest-environment jsdom
// 重排视图与 PDF 之间换算「读到哪里」：换过去是同一段，来回切不会走偏。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, createSignal } from "solid-js";
import { api, type ReaderInfo, type ReadingSpot } from "../api/client";
import type { DocId, Pos } from "../reader/logic/alignment";
import { buildSeqIndex } from "../reader/pdf/pdfSeq";
import { pdfToSpot, spotToPdf } from "../reader/pdf/pdfSpot";
import { heightOf } from "../reader/reading/spot";
import { createNavController } from "../reader/state/navController";
import type { ReaderStore } from "../reader/state/readerStore";
import {
    lastView,
    openingView,
    viewsBefore,
    viewsOf,
    type Mode,
} from "../reader/state/views";

const ALL: Mode[] = ["original", "translated", "split", "reading", "insight"];

const spot = (seq: number, part = 0): ReadingSpot => ({
    block: "",
    fraction: 0,
    seq,
    part,
});

describe("段落与页面位置互换", () => {
    const single = buildSeqIndex(
        {
            1: { t: { page: 1, fraction: 0.4, x: 0.1 } },
            2: { t: { page: 1, fraction: 0.6, x: 0.1 } },
            3: { t: { page: 2, fraction: 0.5, x: 0.1 } },
        },
        "zh",
    );
    const double = buildSeqIndex(
        {
            1: { t: { page: 1, fraction: 0.2, x: 0.1 } },
            2: { t: { page: 1, fraction: 0.7, x: 0.1 } },
            3: { t: { page: 1, fraction: 0.3, x: 0.55 } },
        },
        "zh",
    );

    it("段内的位置按到下一段的距离换算，换回来还是原处", () => {
        const pos = spotToPdf(single, spot(1, 0.5))!;
        expect(pos.page).toBe(1);
        expect(pos.fraction).toBeCloseTo(0.5);
        expect(pdfToSpot(single, pos)).toEqual({
            ...spot(1),
            part: expect.closeTo(0.5),
        });
    });

    it("一段后面隔着大图时，仍停在能看见这一段开头的地方", () => {
        const pos = spotToPdf(single, spot(2, 1))!;
        expect(pos.page).toBe(1);
        expect(pos.fraction).toBeLessThan(0.75);
    });

    it("双栏的页先左栏后右栏", () => {
        expect(spotToPdf(double, spot(3))).toEqual({
            page: 1,
            fraction: expect.closeTo(0.3),
        });
        // 第 2 段从左栏底部开始，读到一半时已经接近右栏
        expect(pdfToSpot(double, { page: 1, fraction: 0.75, x: 0.1 })).toEqual({
            ...spot(2),
            part: expect.any(Number),
        });
    });

    it("第一段之前的题头没有对应的段落", () => {
        const late = buildSeqIndex(
            { 1: { t: { page: 3, fraction: 0.5, x: 0.1 } } },
            "zh",
        );
        expect(pdfToSpot(late, { page: 1, fraction: 0 })).toBeNull();
    });
});

describe("换视图", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => {
            run(0);
            return 0;
        });
        vi.spyOn(api, "putPosition").mockResolvedValue(undefined as never);
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    const PAGE = 1000;
    function pane(side: DocId) {
        const el = document.createElement("div");
        Object.defineProperties(el, {
            clientHeight: { value: 500 },
            scrollHeight: { value: 5 * PAGE },
        });
        return {
            side,
            el,
            pages: () =>
                [1, 2, 3, 4, 5].map((page) => ({
                    page,
                    top: (page - 1) * PAGE,
                    height: PAGE,
                })),
            jump: vi.fn((to: Pos) => {
                el.scrollTop =
                    (to.page - 1 + to.fraction) * PAGE -
                    (to.viewport ?? 0) * 500;
            }),
        };
    }

    function open(first: Mode) {
        const [mode, setMode] = createSignal<Mode>(first);
        const [active, setActive] = createSignal<DocId>("original");
        const seqpos = {
            1: {
                o: { page: 1, fraction: 0.5, x: 0.1 },
                t: { page: 1, fraction: 0.4, x: 0.1 },
            },
            2: {
                o: { page: 3, fraction: 0.2, x: 0.1 },
                t: { page: 2, fraction: 0.6, x: 0.1 },
            },
            3: {
                o: { page: 4, fraction: 0.1, x: 0.1 },
                t: { page: 3, fraction: 0.3, x: 0.1 },
            },
        };
        const panes = {
            original: pane("original"),
            translated: pane("translated"),
        };
        let here = spot(2, 0.1);
        const reading = {
            spot: () => here,
            goTo: vi.fn((to: ReadingSpot) => {
                here = to;
            }),
        };
        const store = {
            taskId: () => "t1",
            task: () => null,
            info: () => ({ documents: {} }),
            views: () => ALL,
            dual: () => null,
            mode,
            setMode,
            active,
            setActive,
            syncing: () => false,
            zoom: () => "page-width",
            swapped: () => false,
            view: () => "pdf",
            seqposMap: () => seqpos,
            seqIndexEn: () => buildSeqIndex(seqpos, "en"),
            seqIndexZh: () => buildSeqIndex(seqpos, "zh"),
            pageCounts: () => ({ original: 5, translated: 5 }),
            handles: () => panes,
            reading: () => reading,
            mapper: () => (pos: Pos) => pos,
            paneVisible: (side: DocId) => mode() === "split" || mode() === side,
        } as unknown as ReaderStore;
        return createRoot((dispose) => ({
            nav: createNavController(store),
            mode,
            panes,
            reading,
            dispose,
        }));
    }

    it("从重排到对照，两栏各自停在同一段；没有滚动就切回来，回到原来那一处", () => {
        const { nav, panes, reading, dispose } = open("reading");
        nav.planModeChange("split");
        expect(panes.original.jump.mock.lastCall![0].page).toBe(3);
        expect(panes.translated.jump.mock.lastCall![0].page).toBe(2);
        nav.planModeChange("reading");
        expect(reading.goTo).toHaveBeenLastCalledWith(spot(2, 0.1));
        dispose();
    });

    it("在 PDF 里滚到别处再切回来，停在新的那一段", () => {
        const { nav, panes, reading, dispose } = open("reading");
        nav.planModeChange("original");
        panes.original.el.scrollTop = 3 * PAGE + 100;
        nav.planModeChange("reading");
        expect(reading.goTo.mock.lastCall![0].seq).toBe(3);
        dispose();
    });

    it("在重排里读到的位置连同对应的页码一起存下来", () => {
        const { nav, dispose } = open("reading");
        nav.persistPosition();
        vi.runAllTimers();
        const saved = vi.mocked(api.putPosition).mock.lastCall![1];
        expect(saved.mode).toBe("reading");
        expect(saved.spot).toEqual(spot(2, 0.1));
        expect(saved.positions!.original!.page).toBe(3);
        expect(saved.positions!.translated!.page).toBe(2);
        dispose();
    });

    it("记住这次选的视图，跟着链接去看原文页时换的不算", () => {
        lastView.set("translated");
        const { nav, mode, dispose } = open("translated");
        nav.planModeChange("reading");
        expect(lastView.get()).toBe("reading");
        nav.planModeChange("original", { skipAutoJump: true });
        expect(mode()).toBe("original");
        expect(lastView.get()).toBe("reading");
        dispose();
    });

    it("精读只记在这一篇上，不算最近一次选的；换回来还在离开的地方", () => {
        lastView.set("split");
        const { nav, mode, panes, dispose } = open("translated");
        panes.translated.el.scrollTop = 2 * PAGE + 300;
        nav.planModeChange("insight");
        const saved = vi.mocked(api.putPosition).mock.lastCall![1];
        expect(saved.mode).toBe("insight");
        expect(saved.positions!.translated!.page).toBe(3);
        expect(lastView.get()).toBe("split");
        nav.planModeChange("original");
        expect(mode()).toBe("original");
        expect(panes.original.jump.mock.lastCall![0].page).toBe(3);
        dispose();
    });
});

describe("有哪几个视图", () => {
    const info = (part: Partial<ReaderInfo>) =>
        ({
            view: "pdf",
            reflow: true,
            documents: { original: {}, translated: {} },
            ...part,
        }) as unknown as ReaderInfo;

    it("有源码的论文五个都有，没有内容的不出现", () => {
        expect(viewsOf(info({}), false)).toEqual(ALL);
        expect(viewsOf(info({ reflow: false }), false)).not.toContain(
            "reading",
        );
        const onlyTranslated = { translated: {} } as ReaderInfo["documents"];
        expect(viewsOf(info({ documents: onlyTranslated }), false)).toEqual([
            "translated",
            "reading",
        ]);
    });

    it("连着别处的服务器时没有助手，不给精读", () => {
        expect(viewsOf(info({}), true)).not.toContain("insight");
        expect(viewsBefore("arxiv", true)).toEqual([]);
    });

    it("没有 PDF 的译文按段落左右对照", () => {
        const rows = info({ view: "html", reflow: false, documents: {} });
        expect(viewsOf(rows, false)).toEqual([
            "original",
            "translated",
            "split",
        ]);
    });

    it("还在翻译时能看进度，也能先精读；助手读不了的来源没得换", () => {
        expect(viewsBefore("arxiv", false)).toEqual(["translated", "insight"]);
        expect(viewsBefore("epub", false)).toEqual([]);
    });
});

describe("回到上次读到的地方", () => {
    /** 从 `top` 开始、高 100 的一块；jsdom 不排版，量出来的位置由这里给 */
    const box = (data: Record<string, string>, top: number) => {
        const node = document.createElement("div");
        const rect = { top, bottom: top + 100 } as DOMRect;
        Object.assign(node.dataset, data);
        node.getBoundingClientRect = () => rect;
        node.getClientRects = () => [rect] as unknown as DOMRectList;
        return node;
    };
    const root = document.createElement("div");
    root.append(
        box({ block: "main.tex:40" }, 0),
        box({ block: 'a "b".tex:0+1', chunk: "7" }, 100),
    );
    const place = { fraction: 0.5, seq: 7, part: 0 };

    it("内容块还在就回到那一块，文件名里有引号也找得到", () => {
        expect(heightOf(root, { ...place, block: "main.tex:40" })).toBe(50);
        expect(heightOf(root, { ...place, block: 'a "b".tex:0+1' })).toBe(150);
    });

    it("内容块认不出来时回到最近的译块", () => {
        expect(heightOf(root, { ...place, block: "b12" })).toBe(100);
    });
});

describe("打开时用哪种视图", () => {
    const narrow = (is: boolean) =>
        vi.stubGlobal("matchMedia", () => ({ matches: is }));
    const without = (...gone: Mode[]) =>
        ALL.filter((mode) => !gone.includes(mode));
    beforeEach(() => narrow(false));
    afterEach(() => {
        vi.unstubAllGlobals();
        lastView.set("split");
    });

    it("这一篇看过就用它上次的，没看过的用最近一次选的", () => {
        lastView.set("reading");
        expect(openingView("translated", ALL)).toBe("translated");
        expect(openingView(undefined, ALL)).toBe("reading");
    });

    it("没有源码就不能重排，退回左右对照", () => {
        lastView.set("reading");
        expect(openingView("reading", without("reading"))).toBe("split");
        lastView.set("original");
        expect(openingView("reading", without("reading"))).toBe("original");
    });

    it("上次停在精读的接着看精读；不能精读、或存着已经没有的视图时，照没看过的来", () => {
        expect(openingView("insight", ALL)).toBe("insight");
        expect(openingView("insight", without("insight"))).toBe("split");
        lastView.set("translated");
        expect(openingView("guide", ALL)).toBe("translated");
    });

    it("只有译文时就看译文", () => {
        expect(openingView(undefined, ["translated"])).toBe("translated");
    });

    it("窄窗口放不下左右对照，先看译文", () => {
        narrow(true);
        expect(openingView(undefined, ALL)).toBe("translated");
        lastView.set("reading");
        expect(openingView(undefined, ALL)).toBe("reading");
    });
});
