// @vitest-environment jsdom
// 高亮存到服务里：标一处存一处；没存进去的不会不声不响地没了。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSignal } from "solid-js";

const mocks = vi.hoisted(() => ({
    highlights: vi.fn(),
    saveHighlights: vi.fn(),
    up: undefined as unknown as () => boolean,
}));
vi.mock("../api/client", async (original) => {
    const { highlights, saveHighlights } = mocks;
    return (await import("./_taskkit")).clientModuleMock(original, {
        highlights,
        saveHighlights,
    });
});
vi.mock("../api/reach", () => ({ reachable: () => mocks.up() }));

import { ApiError, type Highlight, type HighlightsChange } from "../api/client";
import { h } from "../reader/pdf/strings";
import { openHighlights } from "../reader/state/highlights";
import { toast } from "../stores/toastStore";

const [up, setUp] = createSignal(true);
mocks.up = up;

const mark = (id: string, over: Partial<Highlight> = {}): Highlight => ({
    id,
    side: "translated",
    version: "v1",
    page: 1,
    rect: [0, 0, 1, 1],
    color: "#fff066",
    outline: [],
    text: id,
    ...over,
});
const offline = () => new TypeError("Load failed");
const settled = () => vi.advanceTimersByTimeAsync(0);

/** 服务里存着的，按论文分 */
const kept = new Map<string, Map<string, Highlight>>();
const stored = (paper: string) => [...(kept.get(paper)?.keys() ?? [])];
async function save(paper: string, { put, drop }: HighlightsChange) {
    const all = kept.get(paper) ?? new Map<string, Highlight>();
    kept.set(paper, all);
    for (const each of put ?? []) all.set(each.id, each);
    for (const id of drop ?? []) all.delete(id);
}
const said = () => toast.toasts().map((each) => each.text);
const answer = (label: string) =>
    toast
        .toasts()
        .find((each) => each.action?.label === label)
        ?.action?.onClick?.();
/** 关窗口时会不会先问 */
const guarded = () => {
    const e = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
};

let papers = 0;
let id: string;

beforeEach(() => {
    vi.useFakeTimers();
    kept.clear();
    id = `t${++papers}`;
    mocks.saveHighlights.mockReset().mockImplementation(save);
    mocks.highlights.mockReset().mockImplementation(async (paper: string) => ({
        highlights: [...(kept.get(paper)?.values() ?? [])],
    }));
});
afterEach(async () => {
    // 没存完的会留给下一次，用例之间不能互相影响
    mocks.saveHighlights.mockImplementation(save);
    setUp(false);
    setUp(true);
    await settled();
    for (const each of toast.toasts()) toast.dismiss(each.id);
    vi.useRealTimers();
});

it("标一处马上存一处，删掉的也马上去掉", async () => {
    const shelf = openHighlights(id);
    shelf.change([mark("a")]);
    shelf.change([mark("b")]);
    await settled();
    expect(stored(id)).toEqual(["a", "b"]);
    shelf.change([], ["a"]);
    await settled();
    expect(stored(id)).toEqual(["b"]);
    expect(said()).toEqual([]);
});

it("上一次还没存完时又标了几处，等它回来合成一次存", async () => {
    let finish = () => {};
    mocks.saveHighlights.mockImplementationOnce(
        (paper: string, change: HighlightsChange) =>
            new Promise<void>((done) => {
                finish = () => void save(paper, change).then(done);
            }),
    );
    const shelf = openHighlights(id);
    shelf.change([mark("a")]);
    shelf.change([mark("b")]);
    shelf.change([mark("a", { after: "后来补上的字" })]);
    expect(mocks.saveHighlights).toHaveBeenCalledTimes(1);
    finish();
    await settled();
    expect(mocks.saveHighlights).toHaveBeenCalledTimes(2);
    expect(kept.get(id)?.get("a")?.after).toBe("后来补上的字");
    expect(stored(id)).toEqual(["a", "b"]);
});

describe("没存进去", () => {
    it("说出来；离开这篇论文之后，服务一恢复就补存", async () => {
        mocks.saveHighlights.mockRejectedValueOnce(offline());
        openHighlights(id).change([mark("a")]);
        await settled();
        expect(said()).toEqual([h.unsaved(1)]);
        openHighlights("另一篇").change([mark("z")]);
        await settled();
        expect(stored(id)).toEqual([]);
        setUp(false);
        setUp(true);
        await settled();
        expect(stored(id)).toEqual(["a"]);
        expect(said()).toEqual([h.saved]);
    });

    it("服务连得上却存不了，点「再存一次」", async () => {
        mocks.saveHighlights.mockRejectedValueOnce(new ApiError(500, "磁盘满"));
        openHighlights(id).change([mark("a"), mark("b")]);
        await settled();
        expect(said()).toEqual([h.unsaved(2)]);
        answer(h.saveAgain);
        await settled();
        expect([stored(id), said()]).toEqual([["a", "b"], [h.saved]]);
    });

    it("回到那篇论文时还看得到，也还能删", async () => {
        mocks.saveHighlights.mockRejectedValue(offline());
        openHighlights(id).change([mark("a"), mark("b")]);
        await settled();
        const back = openHighlights(id);
        expect((await back.read()).map((each) => each.id)).toEqual(["a", "b"]);
        back.change([], ["a"]);
        await settled();
        expect((await back.read()).map((each) => each.id)).toEqual(["b"]);
    });

    it("只有这时关窗口才问，并且最后再存一次", async () => {
        const shelf = openHighlights(id);
        shelf.change([mark("a")]);
        await settled();
        expect(guarded()).toBe(false);
        mocks.saveHighlights.mockRejectedValueOnce(offline());
        shelf.change([mark("b")]);
        await settled();
        expect(guarded()).toBe(true);
        window.dispatchEvent(new Event("pagehide"));
        await settled();
        expect(mocks.saveHighlights).toHaveBeenLastCalledWith(
            id,
            { put: [mark("b")], drop: [] },
            { keepalive: true },
        );
        expect(guarded()).toBe(false);
    });

    it("论文已经彻底删掉的，不再说", async () => {
        mocks.saveHighlights.mockRejectedValueOnce(new ApiError(404, "没有"));
        openHighlights(id).change([mark("a")]);
        await settled();
        expect([said(), guarded()]).toEqual([[], false]);
    });
});

describe("取以前标的", () => {
    it("取到的和刚标的合在一起，改过的以后来的为准", async () => {
        await save(id, { put: [mark("a"), mark("b"), mark("c")], drop: [] });
        const shelf = openHighlights(id);
        shelf.change([mark("b", { page: 9 }), mark("d")], ["a"]);
        const list = await shelf.read();
        expect(list.map((each) => [each.id, each.page])).toEqual([
            ["b", 9],
            ["c", 1],
            ["d", 1],
        ]);
    });

    it("服务断着就等它恢复", async () => {
        await save(id, { put: [mark("a")], drop: [] });
        setUp(false);
        const got = vi.fn();
        void openHighlights(id).read().then(got);
        await settled();
        expect(mocks.highlights).not.toHaveBeenCalled();
        setUp(true);
        await settled();
        expect(got).toHaveBeenCalledWith([mark("a")]);
    });

    it("服务答了却给不出来，说出来，由人再取", async () => {
        await save(id, { put: [mark("a")], drop: [] });
        mocks.highlights.mockRejectedValueOnce(new ApiError(500, "坏了"));
        const got = vi.fn();
        void openHighlights(id).read().then(got);
        await settled();
        expect([said(), got.mock.calls]).toEqual([[h.unread], []]);
        answer(h.readAgain);
        await settled();
        expect(got).toHaveBeenCalledWith([mark("a")]);
    });
});
