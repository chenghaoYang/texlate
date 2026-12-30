// @vitest-environment jsdom
// 在一篇论文上停留了多久：窗口看得见才算，每隔一会儿报一次，离开时把剩下的报上。
import { createSignal } from "solid-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../api/client";
import type { ReaderStore } from "../reader/state/readerStore";
import { countStay } from "../reader/state/stay";
import { mountToBody, unmountLast } from "./helpers";

const MINUTE = 60_000;
let hidden = false;
const report = () => vi.spyOn(api, "putPosition").mockResolvedValue(undefined);
let put: ReturnType<typeof report>;

beforeEach(() => {
    vi.useFakeTimers();
    hidden = false;
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
    put = report();
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

/** 打开一篇；ready 是有没有内容可读 */
function open(ready = true) {
    const [id, setId] = createSignal("a");
    const [hasPaper, setReady] = createSignal(ready);
    mountToBody(() => {
        countStay({ taskId: id, hasPaper } as unknown as ReaderStore);
        return null;
    });
    return { setId, setReady };
}
function show(on: boolean) {
    hidden = !on;
    document.dispatchEvent(new Event("visibilitychange"));
}
/** 一篇一共报了多少秒 */
const total = (id = "a") =>
    put.mock.calls
        .filter(([task]) => task === id)
        .reduce((sum, [, state]) => sum + (state.seconds ?? 0), 0);

it("每半分钟报一次，离开时把剩下的报上", () => {
    open();
    vi.advanceTimersByTime(MINUTE);
    expect(total()).toBe(60);
    vi.advanceTimersByTime(8000);
    expect(total()).toBe(60);
    unmountLast();
    expect(total()).toBe(68);
    vi.advanceTimersByTime(MINUTE);
    expect(total()).toBe(68);
});

it("窗口看不见的时候不算", () => {
    open();
    vi.advanceTimersByTime(10_000);
    show(false);
    vi.advanceTimersByTime(10 * MINUTE);
    expect(total()).toBe(10);
    show(true);
    vi.advanceTimersByTime(5000);
    unmountLast();
    expect(total()).toBe(15);
});

it("还没有内容可读时不算，打开一闪而过的也不报", () => {
    const { setReady } = open(false);
    vi.advanceTimersByTime(MINUTE);
    expect(put).not.toHaveBeenCalled();
    setReady(true);
    vi.advanceTimersByTime(500);
    unmountLast();
    expect(put).not.toHaveBeenCalled();
});

it("换到另一篇时各算各的", () => {
    const { setId } = open();
    vi.advanceTimersByTime(12_000);
    setId("b");
    vi.advanceTimersByTime(7000);
    unmountLast();
    expect([total("a"), total("b")]).toEqual([12, 7]);
});

it("电脑睡了一夜，只当停了半分钟", () => {
    open();
    vi.setSystemTime(Date.now() + 8 * 60 * MINUTE);
    const now = performance.now();
    vi.spyOn(performance, "now").mockReturnValue(now + 8 * 60 * MINUTE);
    unmountLast();
    expect(total()).toBe(30);
});
