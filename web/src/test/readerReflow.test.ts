// @vitest-environment jsdom
// 重排稿什么时候去取、没取到之后什么时候再取。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, createSignal } from "solid-js";

const mocks = vi.hoisted(() => ({
    fetched: vi.fn(),
    up: undefined as unknown as () => boolean,
}));
vi.mock("../api/client", async (original) =>
    (await import("./_taskkit")).clientModuleMock(original, {
        readingDocument: mocks.fetched,
    }),
);
vi.mock("../api/reach", () => ({ reachable: () => mocks.up() }));

import { ApiError } from "../api/client";
import { createReflow, type Reflow } from "../reader/state/reflow";

const offline = () => new TypeError("Load failed");
const crashed = () => new ApiError(500, "boom");
const paper = { blocks: [] };

let dispose = () => {};
let papers = 0;
/** 一个打开着的阅读器；`now` 改它的状态 */
function begin(first: { wanted?: boolean; watched?: boolean } = {}) {
    const [up, setUp] = createSignal(true);
    const [version, setVersion] = createSignal("v1");
    const [wanted, setWanted] = createSignal(first.wanted ?? true);
    const [watched, setWatched] = createSignal(first.watched ?? true);
    mocks.up = up;
    const id = `t${++papers}`; // 取过的会记住，每个用例换一篇
    const reflow = createRoot((off): Reflow => {
        dispose = off;
        return createReflow({ taskId: () => id, version, wanted, watched });
    });
    return { reflow, setUp, setVersion, setWanted, setWatched };
}
const times = () => mocks.fetched.mock.calls.length;
const settled = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
    vi.useFakeTimers();
    mocks.fetched.mockReset().mockResolvedValue(paper);
});
afterEach(() => {
    dispose();
    vi.useRealTimers();
});

it("有人要用时才取，换版之后取新的一份，同一版不重复取", async () => {
    const { reflow, setWanted, setVersion } = begin({ wanted: false });
    await settled();
    expect(times()).toBe(0);
    setWanted(true);
    await settled();
    expect([times(), reflow.doc()]).toEqual([1, paper]);
    setWanted(false);
    setWanted(true);
    setVersion("v2");
    await settled();
    setVersion("v1");
    await settled();
    expect(times()).toBe(2);
});

describe("没有取到", () => {
    it("服务断开过，一恢复就再取，不管正在看哪个视图", async () => {
        mocks.fetched.mockRejectedValueOnce(offline());
        const { reflow, setUp } = begin({ watched: false });
        await settled();
        expect(reflow.trouble()).toBe("unreachable");
        setUp(false);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(times()).toBe(1);
        setUp(true);
        await settled();
        expect([times(), reflow.trouble(), reflow.doc()]).toEqual([
            2,
            undefined,
            paper,
        ]);
    });

    it("服务看着没断，有人等着就隔几秒再取，直到取到", async () => {
        mocks.fetched
            .mockRejectedValueOnce(offline())
            .mockRejectedValueOnce(offline());
        const { reflow } = begin();
        await settled();
        await vi.advanceTimersByTimeAsync(4000);
        expect([times(), reflow.trouble()]).toEqual([2, "unreachable"]);
        await vi.advanceTimersByTimeAsync(4000);
        expect([times(), reflow.trouble()]).toEqual([3, undefined]);
    });

    it("服务说排的时候出了错，不反复去问；再切过来看才再取", async () => {
        mocks.fetched.mockRejectedValueOnce(crashed());
        const { reflow, setWatched } = begin();
        await settled();
        await vi.advanceTimersByTimeAsync(60_000);
        expect([times(), reflow.trouble()]).toEqual([1, "failed"]);
        setWatched(false);
        await settled();
        expect(times()).toBe(1);
        setWatched(true);
        await settled();
        expect([times(), reflow.trouble()]).toEqual([2, undefined]);
    });

    it("没有源码的不再取", async () => {
        mocks.fetched.mockRejectedValue(
            new ApiError(404, "no source", "no_latex_source"),
        );
        const { reflow, setUp, setWatched } = begin();
        await settled();
        setWatched(false);
        setUp(false);
        setWatched(true);
        setUp(true);
        await vi.advanceTimersByTimeAsync(60_000);
        expect([times(), reflow.trouble()]).toEqual([1, "none"]);
    });

    it("再取的时候原因还在，说得出正在取", async () => {
        mocks.fetched.mockRejectedValueOnce(crashed());
        const { reflow } = begin();
        await settled();
        reflow.retry();
        expect([reflow.busy(), reflow.trouble()]).toEqual([true, "failed"]);
        await settled();
        expect([reflow.busy(), reflow.trouble()]).toEqual([false, undefined]);
    });

    it("换版之后没取到，手里那一份还在", async () => {
        const { reflow, setVersion } = begin();
        await settled();
        mocks.fetched.mockRejectedValueOnce(crashed());
        setVersion("v2");
        await settled();
        expect([reflow.trouble(), reflow.doc()]).toEqual(["failed", paper]);
    });
});
