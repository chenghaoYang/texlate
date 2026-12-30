// @vitest-environment jsdom
// 重排视图与 PDF 之间换算「读到哪里」：换过去是同一段，来回切不会走偏。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, createSignal } from "solid-js";
import {
    api,
    type Alignment,
    type DocBlock,
    type DocText,
    type ReaderInfo,
    type ReadingSpot,
} from "../api/client";
import type { DocId, Pos } from "../reader/logic/alignment";
import { buildSeqIndex, type SeqPosMap } from "../reader/pdf/pdfSeq";
import { heightOf, spotAt, START } from "../reader/reading/spot";
import { createCrossing } from "../reader/state/crossing";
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
/** 阅读线停在第几块上；那一块不是正文时，译块是前面最近的一段 */
const on = (block: string, seq?: number, part = 0): ReadingSpot => ({
    block,
    fraction: 0,
    seq,
    part,
});

describe("重排稿与 PDF 之间找同一处", () => {
    const text = (seq: number | null): DocText => ({
        en: ["words"],
        zh: ["文字"],
        seq,
    });
    const heading = (id: string, seq: number | null = null): DocBlock => ({
        type: "heading",
        id,
        level: 1,
        number: "1",
        appendix: false,
        text: text(seq),
    });
    const para = (id: string, seq: number): DocBlock => ({
        type: "para",
        id,
        text: text(seq),
    });
    const figure = (id: string, seq: number): DocBlock => ({
        type: "float",
        id,
        kind: "figure",
        number: "1",
        caption: text(seq),
        blocks: [{ type: "images", id: `${id}i`, rows: [] }],
    });
    const label = (key: string, page: number, fraction: number) => {
        const place = { dest: `${key}.dest`, page, fraction };
        return { key, kind: "x", original: place, translated: place };
    };
    const at = (page: number, fraction: number, x = 0.1) => ({
        t: { page, fraction, x },
    });

    /** 一篇论文：各块、标签贴在哪一块、标签和译块在 PDF 里的位置 */
    function paper(from: {
        seqpos: SeqPosMap;
        blocks?: DocBlock[];
        labels?: Record<string, string>;
        references?: NonNullable<Alignment["references"]>;
        regions?: Alignment["regions"];
    }) {
        const { seqpos, blocks, labels = {}, references, regions } = from;
        const crossing = createCrossing({
            view: () => "pdf",
            dual: () => null,
            info: () => ({ alignment: { references, regions } }),
            reflow: {
                doc: () => blocks && { blocks, labels, references: [] },
            },
            seqIndexEn: () => buildSeqIndex(seqpos, "en"),
            seqIndexZh: () => buildSeqIndex(seqpos, "zh"),
            mapper: () => (pos: Pos) => pos,
        } as unknown as ReaderStore);
        const side = "translated";
        return {
            toPdf: (spot: ReadingSpot) => {
                const { page, fraction } = crossing.toPane({ spot }, side)!;
                return page + fraction;
            },
            toReading: (pos: Pos, last?: ReadingSpot) =>
                crossing.toReading({ side, pos }, last),
        };
    }
    const pos = (line: number): Pos => ({
        page: Math.floor(line),
        fraction: line - Math.floor(line),
    });

    const single = paper({
        seqpos: { 1: at(1, 0.4), 2: at(1, 0.6), 3: at(2, 0.5) },
    });

    it("段内的位置按到下一段的距离换算，换回来还是原处", () => {
        expect(single.toPdf(spot(1, 0.5))).toBeCloseTo(1.5);
        expect(single.toReading(pos(1.5))).toEqual({
            ...spot(1),
            part: expect.closeTo(0.5),
        });
    });

    it("停在一段的开头时，存取的误差不会让它落到前一段", () => {
        expect(single.toReading(pos(1.5999))).toEqual(spot(2));
    });

    it("一段后面隔着大图时，仍停在能看见这一段开头的地方", () => {
        expect(single.toPdf(spot(2, 1))).toBeLessThan(1.75);
    });

    const double = paper({
        seqpos: {
            1: at(1, 0.2),
            2: at(1, 0.7),
            3: at(1, 0.3, 0.55),
            4: at(2, 0.1),
            5: at(2, 0.3, 0.55),
        },
    });

    it("双栏的页先左栏后右栏", () => {
        expect(double.toPdf(spot(3))).toBeCloseTo(1.3);
        // 第 2 段从左栏底部开始，读完就到右栏
        expect(double.toReading({ page: 1, fraction: 0.75, x: 0.1 }).seq).toBe(
            2,
        );
    });

    it("双栏的页滚动时不知道看的是哪一栏，选离上次读到的地方近的", () => {
        expect(double.toReading(pos(1.4)).seq).toBe(1);
        expect(double.toReading(pos(1.4), spot(3)).seq).toBe(3);
        expect(double.toReading(pos(1.4), spot(4)).seq).toBe(3);
        expect(double.toReading(pos(1.4), spot(1)).seq).toBe(1);
    });

    it("单栏里跟在行内标题后面的段落从右半边开始，不当成双栏", () => {
        const runIn = paper({
            seqpos: {
                1: at(1, 0.2),
                2: at(1, 0.4, 0.7),
                3: at(1, 0.6),
                4: at(2, 0.2),
            },
        });
        expect(runIn.toPdf(spot(1, 1))).toBeLessThanOrEqual(1.4);
        expect(runIn.toReading(pos(1.5)).seq).toBe(2);
        expect(runIn.toReading(pos(1.7)).seq).toBe(3);
    });

    // 编号随源文件走，和阅读的先后无关；小标题和插图没有译块落点
    const whole = paper({
        blocks: [
            { type: "abstract", id: "b0", blocks: [para("b0a", 30)] },
            heading("b1", 31),
            para("b2", 8),
            figure("b3", 32),
            para("b4", 5),
            heading("b5"),
            para("b6", 7),
            { type: "quote", id: "b7", blocks: [para("b7a", 33)] },
        ],
        labels: { "sec:intro": "b1", "fig:one": "b3i" },
        references: [label("sec:intro", 1, 0.5), label("fig:one", 3, 0.1)],
        regions: [
            {
                id: "fig:one.dest",
                original: { page: 3, start: 0.1, end: 0.3 },
                translated: { page: 3, start: 0.1, end: 0.3 },
            },
        ],
        seqpos: { 8: at(1, 0.54), 5: at(2, 0.6), 7: at(3, 0.5) },
    });

    it("小标题、插图换过去停在它们自己那里，换回来还是它们", () => {
        expect(whole.toPdf(on("b1", 31))).toBeCloseTo(1.5);
        expect(whole.toReading(pos(1.5)).block).toBe("b1");
        // 图没有译块，最近的是前一段
        expect(whole.toPdf(on("b3", 8, 1))).toBeCloseTo(3.1);
        expect(whole.toPdf(on("b3", 32))).toBeCloseTo(3.1);
        expect(whole.toReading(pos(3.2))).toMatchObject({
            block: "b3",
            fraction: expect.closeTo(0.5),
        });
    });

    it("图的下面又是正文，算在图之前那一段里", () => {
        expect(whole.toReading(pos(3.4)).seq).toBe(5);
    });

    it("没有标签的小标题挨着后面那一段，别的接在前面那一段的末尾", () => {
        expect(whole.toPdf(on("b5", 5, 1))).toBeCloseTo(3.5);
        const quoted = whole.toPdf(on("b7", 33));
        expect(quoted).toBeGreaterThanOrEqual(3.5);
        expect(quoted).toBeLessThan(3.7);
    });

    it("第一段正文之前是题目、作者和摘要，换过去停在文章开头", () => {
        expect(whole.toReading(pos(1.3))).toEqual(START);
        expect(whole.toPdf(START)).toBe(1);
        expect(whole.toPdf(on("b0", 30, 0.5))).toBe(1);
    });
});

describe("重排视图里读到哪里", () => {
    const block = (id: string, top: number) => {
        const box = document.createElement("p");
        box.dataset.block = id;
        box.getBoundingClientRect = () =>
            ({ top, bottom: top + 100 }) as DOMRect;
        return box;
    };
    const tops = [block("a", 300), block("b", 420)];

    it("阅读线还在题目那里时是文章开头", () => {
        expect(spotAt(tops, 180)).toEqual(START);
    });

    it("进了正文就是那一块，和它的几分之几处", () => {
        expect(spotAt(tops, 350)).toMatchObject({ block: "a", fraction: 0.5 });
        expect(spotAt(tops, 445)).toMatchObject({ block: "b", fraction: 0.25 });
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
        const pending: Partial<Record<DocId, Pos>> = {};
        const store = {
            taskId: () => "t1",
            task: () => null,
            info: () => ({ documents: {} }),
            setPendingPos: (side: DocId, pos: Pos | undefined) => {
                pending[side] = pos;
            },
            takePendingPos: (side: DocId) => {
                const pos = pending[side];
                delete pending[side];
                return pos;
            },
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
            reflow: { doc: () => undefined },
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

    it("指定去看哪一处时停在那里，切回来也回到那里", () => {
        const { nav, panes, reading, dispose } = open("reading");
        nav.planModeChange("original", { at: { spot: spot(3) } });
        expect(panes.original.jump.mock.lastCall![0].page).toBe(4);
        nav.planModeChange("reading");
        expect(reading.goTo).toHaveBeenLastCalledWith(spot(3));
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

    it("停在 PDF 最上面时换过去，停在文章开头，题目露在外面", () => {
        const { nav, reading, dispose } = open("translated");
        nav.planModeChange("reading");
        expect(reading.goTo).toHaveBeenLastCalledWith(START);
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
        // 换回来的那一刻就记下，不等一秒后量好位置
        expect(vi.mocked(api.putPosition).mock.lastCall![1]).toMatchObject({
            mode: "original",
            positions: {},
        });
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
