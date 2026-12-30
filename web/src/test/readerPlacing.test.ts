// @vitest-environment jsdom
// 一栏挂上来停在哪里：链接指着的那一段一时找不到时等到找得到，再打开时听最新的那个位置。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot } from "solid-js";
import {
    api,
    ApiError,
    type AlignResponse,
    type ReaderInfo,
    type ReadingState,
} from "../api/client";
import type { DocId, Pos } from "../reader/logic/alignment";
import type { AlignController } from "../reader/state/alignController";
import type { CommandBus } from "../reader/state/commandBus";
import { createNavController } from "../reader/state/navController";
import { createPanes } from "../reader/state/panes";
import {
    clearReadingCacheForTest,
    createReaderStore,
    type AnyHandle,
} from "../reader/state/readerStore";
import { navigate, resetRouterForTest } from "../router";
import { taskStore } from "../stores/tasks";
import { arxivSnap, pdfInfo } from "./_readerkit";

const TID = "t_place";
const SIDES = ["original", "translated"] as const;
const PAGE = 1000;
const spot = (page: number, fraction = 0): Pos => ({ page, fraction });

/** 五页、每页一千高的一栏，记下被带去过哪些地方 */
function pdfPane(side: DocId) {
    const el = document.createElement("div");
    Object.defineProperties(el, {
        clientHeight: { value: PAGE },
        scrollHeight: { value: 5 * PAGE },
    });
    const went: Pos[] = [];
    const go = (pos: Pos) => {
        went.push(pos);
        el.scrollTop = (pos.page - 1 + pos.fraction) * PAGE;
    };
    const pane = {
        side,
        el,
        pages: () =>
            [1, 2, 3, 4, 5].map((page) => ({
                page,
                top: (page - 1) * PAGE,
                height: PAGE,
            })),
        jump: go,
        gotoPage: (page: number) => go(spot(page)),
        syncLayout: (pos?: Pos) => {
            if (pos) go(pos);
            return true;
        },
    } as unknown as AnyHandle;
    return { pane, el, went };
}

function answer(over: Partial<ReaderInfo> = {}) {
    vi.spyOn(api, "reader").mockImplementation(async () =>
        pdfInfo(TID, { alignment: { kind: "none" }, ...over }),
    );
}

const closers: (() => void)[] = [];
async function open() {
    const row = document.createElement("div");
    row.className = "panes";
    document.body.append(row);
    const made = createRoot((close) => {
        closers.push(close);
        const store = createReaderStore({ taskId: () => TID });
        const nav = createNavController(store);
        const cmd = { wireSelPane() {}, unwireSelPane() {} };
        const panes = createPanes(
            store,
            nav,
            cmd as unknown as CommandBus,
            { syncPanes() {} } as unknown as AlignController,
        );
        return { store, nav, panes, close };
    });
    await vi.waitFor(() => expect(made.store.info()).not.toBeNull());
    /** 像 PdfPane 那样：先取去处排好版，再报到 */
    const show = (side: DocId) => {
        const one = pdfPane(side);
        row.append(one.el);
        const to = made.panes.takeTarget(side);
        if (to) one.pane.jump(to);
        made.panes.ready(side, one.pane);
        return one;
    };
    return { ...made, show };
}

beforeEach(() => {
    window.location.hash = `#/reader/${TID}`;
    resetRouterForTest();
    clearReadingCacheForTest();
    vi.spyOn(api, "snapshot").mockResolvedValue(arxivSnap(TID));
    vi.spyOn(api, "refsKept").mockResolvedValue({ kept: {} });
    vi.spyOn(api, "putPosition").mockResolvedValue(undefined);
    vi.stubGlobal(
        "fetch",
        vi.fn(() => Promise.resolve(new Response("{}", { status: 404 }))),
    );
});
afterEach(() => {
    for (const close of closers.splice(0)) close();
    taskStore.unwatch(TID);
    document.body.innerHTML = "";
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("链接指着一段，句子对照还没算好", () => {
    const FOUND: AlignResponse = {
        seqpos: { "7": { o: spot(3, 0.2), t: spot(4, 0.5) } },
    };
    const kept = { positions: { original: spot(2), translated: spot(2) } };
    let settle!: (found: AlignResponse) => void;

    beforeEach(() => {
        answer({ align_pending: true, seqpos: {}, reading: kept });
        vi.spyOn(api, "align").mockImplementation(
            () => new Promise((resolve) => (settle = resolve)),
        );
    });
    async function openAt(hash: string) {
        window.location.hash = hash;
        resetRouterForTest();
        const reader = await open();
        const [en, zh] = SIDES.map(reader.show);
        // 等的时候先停在上次的地方
        expect([en.went, zh.went]).toEqual([[spot(2)], [spot(2)]]);
        reader.store.setPdfSettled(true);
        await vi.waitFor(() => expect(api.align).toHaveBeenCalledOnce());
        return { ...reader, en, zh };
    }
    const arrive = async (store: { alignPending(): boolean }) => {
        settle(FOUND);
        await vi.waitFor(() => expect(store.alignPending()).toBe(false));
    };

    it("算好了两栏一起过去，只去一次", async () => {
        const { store, en, zh } = await openAt(`#/reader/${TID}?seq=7`);
        await arrive(store);
        expect(en.went.slice(1)).toEqual([spot(3, 0.2)]);
        expect(zh.went.slice(1)).toEqual([spot(4, 0.5)]);

        // 之后对照再有变化，不再把人拉回来
        await store.loadReader({ preserveReading: true });
        await arrive(store);
        expect([en.went.length, zh.went.length]).toEqual([2, 2]);
    });

    it("已经打开时换到另一段，也等得到", async () => {
        const { store, en, zh } = await openAt(`#/reader/${TID}`);
        navigate({ page: "reader", taskId: TID, seq: 7 });
        await arrive(store);
        expect(en.went.at(-1)).toEqual(spot(3, 0.2));
        expect(zh.went.at(-1)).toEqual(spot(4, 0.5));
    });

    it("等的时候滚动过、翻过页，就不再过去", async () => {
        const hash = `#/reader/${TID}?seq=7`;
        const rolled = await openAt(hash);
        rolled.zh.el.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
        await arrive(rolled.store);
        expect([rolled.en.went.length, rolled.zh.went.length]).toEqual([1, 1]);
        rolled.close();
        clearReadingCacheForTest();

        vi.mocked(api.align).mockClear();
        const turned = await openAt(hash);
        turned.nav.stepPage(1);
        await arrive(turned.store);
        const went = [...turned.en.went, ...turned.zh.went];
        expect(went).not.toContainEqual(spot(3, 0.2));
        expect(went).not.toContainEqual(spot(4, 0.5));
    });

    it("一次没取到，隔一会儿再取；服务说没有就不再问", async () => {
        vi.mocked(api.align)
            .mockRejectedValueOnce(new TypeError("offline"))
            .mockRejectedValueOnce(new ApiError(502, "busy"))
            .mockResolvedValueOnce(FOUND);
        const { store, show } = await open();
        SIDES.map(show);
        vi.useFakeTimers();
        store.setPdfSettled(true);
        await vi.advanceTimersByTimeAsync(3_000);
        expect(api.align).toHaveBeenCalledTimes(2);
        expect(store.alignPending()).toBe(true);
        await vi.advanceTimersByTimeAsync(15_000);
        expect(store.seqposMap()).toEqual(FOUND.seqpos);
        expect(store.alignPending()).toBe(false);

        vi.mocked(api.align).mockRejectedValueOnce(new ApiError(404, "gone"));
        await store.loadReader({ preserveReading: true });
        await vi.advanceTimersByTimeAsync(90_000);
        expect(api.align).toHaveBeenCalledTimes(4);
        expect(store.alignPending()).toBe(false);
    });
});

it("藏起来又露出来的一栏换了新版，仍和另一栏对齐", async () => {
    answer();
    const { store, panes, show } = await open();
    const [en, zh] = SIDES.map(show);
    // 藏着的时候要它去第 4 页，露出来时去了
    store.setPendingPos("translated", spot(4));
    expect(panes.takeTarget("translated")).toEqual(spot(4));

    en.el.scrollTop = 1.5 * PAGE;
    panes.gone("translated", zh.pane);
    const fresh = show("translated");
    expect(fresh.el.scrollTop).toBe(en.el.scrollTop);
});

describe("再打开时停在哪里", () => {
    const read = (page: number): ReadingState => ({
        document_version: "v-zh",
        mode: "translated",
        positions: { translated: spot(page) },
    });
    const place = async () => {
        const { store, close } = await open();
        const page = store.info()?.reading?.positions?.translated?.page;
        return { page, close };
    };
    /** 打开，读到第 2 页，离开 */
    async function readOnce() {
        answer({ reading: read(1) });
        const { nav, show, close } = await open();
        const { el } = show("translated");
        el.scrollTop = PAGE;
        nav.onUserScroll("translated");
        close();
    }

    it("别的窗口后来又往下读了，就停在那边", async () => {
        await readOnce();
        await vi.waitFor(async () => {
            answer({ reading: read(5) });
            const { page, close } = await place();
            close();
            expect(page).toBe(5);
        });
    });

    it("离开时的位置服务还没收下，它答的是旧的，停在离开的地方", async () => {
        vi.mocked(api.putPosition).mockReturnValue(new Promise(() => {}));
        await readOnce();
        answer({ reading: read(1) });
        expect((await place()).page).toBe(2);
    });

    it("没存成的也以离开的地方为准", async () => {
        vi.mocked(api.putPosition).mockRejectedValue(new TypeError("offline"));
        await readOnce();
        answer({ reading: read(1) });
        expect((await place()).page).toBe(2);
    });
});
