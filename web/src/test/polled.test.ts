// @vitest-environment jsdom
// 轮询读取：操作的答复先到时，还在路上的旧读取不能盖住它；换一份数据后旧的不再出现。

import { createRoot } from "solid-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { reportUnreachable } from "../api/reach";
import { createPolled, keepTrying, type Polled } from "../explore/polled";

interface Job {
    id: string;
    busy: boolean;
}

let replies: ((value: Job | Error) => void)[] = [];
const load = () =>
    new Promise<Job>((resolve, reject) =>
        replies.push((value) =>
            value instanceof Error ? reject(value) : resolve(value),
        ),
    );
let polled: Polled<Job>;
let dispose: () => void;

beforeEach(() => {
    vi.useFakeTimers();
    replies = [];
    createRoot((off) => {
        dispose = off;
        polled = createPolled<Job>(load, (job) => job.busy, 1000);
        keepTrying(polled, 4000);
    });
});
afterEach(() => {
    dispose();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

const settle = () => vi.advanceTimersByTimeAsync(0);

it("操作的答复作废还在路上的旧读取，并接着轮询", async () => {
    void polled.refresh();
    polled.accept({ id: "新", busy: true });
    expect(polled.loading()).toBe(false);
    replies[0]({ id: "旧", busy: false });
    await settle();
    expect(polled.data()?.id).toBe("新");
    await vi.advanceTimersByTimeAsync(1000);
    expect(replies).toHaveLength(2);
});

it("换成读另一份以后，先前那份晚到也不出现", async () => {
    void polled.refresh();
    replies[0]({ id: "甲", busy: true });
    await settle();
    expect(polled.data()?.id).toBe("甲");
    void polled.refresh();
    polled.reset();
    expect(polled.data()).toBeUndefined();
    replies[1]({ id: "甲", busy: true });
    await vi.advanceTimersByTimeAsync(5000);
    expect(polled.data()).toBeUndefined();
    expect(replies).toHaveLength(2);
});

it("看着的时候断开了，隔一会儿自己再连", async () => {
    void polled.refresh();
    replies[0]({ id: "甲", busy: true });
    await vi.advanceTimersByTimeAsync(1000);
    replies[1](new Error("断开"));
    await settle();
    expect(polled.error()).not.toBe("");
    expect(polled.data()?.id).toBe("甲");
    await vi.advanceTimersByTimeAsync(4000);
    replies[2]({ id: "甲", busy: false });
    await settle();
    expect(polled.error()).toBe("");
});

it("一开始就没读到的，等服务恢复了自己重读", async () => {
    let up = false;
    vi.stubGlobal("fetch", async () => {
        if (!up) throw new TypeError("Load failed");
        return new Response("{}");
    });
    void polled.refresh();
    replies[0](new Error("连不上"));
    void reportUnreachable();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(replies).toHaveLength(1);
    up = true;
    await vi.advanceTimersByTimeAsync(4000);
    replies[1]({ id: "甲", busy: false });
    await settle();
    expect(polled.data()?.id).toBe("甲");
    expect(polled.error()).toBe("");
});
