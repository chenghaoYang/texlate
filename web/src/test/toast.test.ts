// @vitest-environment jsdom
// toastStore 契约回归 —— push / key 去重 / TTL / 栈上限 / action
// （预研 14 探针的落地版 + 后补实测抓到的 dedupe-换新-action 死角）。
// store 依赖 window.setTimeout——必须 jsdom 环境（node 下 push 抛
// ReferenceError——已实测）；计时断言走 vi.useFakeTimers。

import { afterEach, describe, expect, it, vi } from "vitest";
import { toast } from "../stores/toastStore";

afterEach(() => {
    vi.useRealTimers();
    toast.clear();
});

describe("toast store", () => {
    it("push：入栈并回 id；ok 默认 4500ms / err 9000ms", () => {
        vi.useFakeTimers();
        const a = toast.ok("done");
        const b = toast.err("boom");
        const list = toast.toasts();
        expect(list.map((x) => x.id)).toEqual([a, b]);
        expect(list[0].kind).toBe("ok");
        expect(list[0].ttl).toBe(4500);
        expect(list[1].kind).toBe("err");
        expect(list[1].ttl).toBe(9000);
    });

    it("只告诉人一件事的那种，不写成做成了，停留时间与做成了一样", () => {
        toast.note("没有存储对“DeepSeek”的修改");
        expect(toast.toasts()).toMatchObject([{ kind: "note", ttl: 4500 }]);
    });

    it("TTL：到点自动消条", () => {
        vi.useFakeTimers();
        toast.ok("gone", { ttl: 1000 });
        expect(toast.toasts()).toHaveLength(1);
        vi.advanceTimersByTime(1500);
        expect(toast.toasts()).toHaveLength(0);
    });

    it("同 key 的由新的顶替：不多出一条，重新计时，停留多久也按新的来", () => {
        vi.useFakeTimers();
        const a = toast.ok("v1", { key: "k", ttl: 1000 });
        vi.advanceTimersByTime(600);
        expect(toast.ok("v2", { key: "k", ttl: 1000 })).toBe(a);
        expect(toast.toasts().map((item) => item.text)).toEqual(["v2"]);
        vi.advanceTimersByTime(900);
        expect(toast.toasts()).toHaveLength(1);
        vi.advanceTimersByTime(200);
        expect(toast.toasts()).toHaveLength(0);

        toast.push({ kind: "wait", text: "正在连接", key: "k", ttl: Infinity });
        toast.err("没有连上", { key: "k" });
        expect(toast.toasts()[0].ttl).toBe(9000);
    });

    it("顶替之后按钮也是新的：没做成的消息不会带着上一步的撤销", () => {
        const undo = vi.fn();
        toast.ok("删除了“A”", {
            key: "terms",
            action: { label: "撤销", onClick: undo },
        });
        const id = toast.err("没有存上：磁盘满了", { key: "terms" });
        expect(toast.toasts()[0].action).toBeUndefined();
        toast.act(id);
        expect(undo).not.toHaveBeenCalled();

        const which: string[] = [];
        for (const name of ["A1", "A2"])
            toast.ok(name, {
                key: "terms",
                action: { label: name, onClick: () => void which.push(name) },
            });
        expect(toast.toasts().map((item) => item.action?.label)).toEqual([
            "A2",
        ]);
        toast.act(toast.toasts()[0].id);
        expect(which).toEqual(["A2"]);
    });

    it("栈上限 3：超出逐最旧，新条必落", () => {
        vi.useFakeTimers();
        for (let i = 0; i < 5; i++) toast.ok(`m${i}`, { ttl: 60_000 });
        expect(toast.toasts().map((x) => x.text)).toEqual(["m2", "m3", "m4"]);
    });

    it("action：act() 跑 onClick 并收条；href 挂 toast.action 供 host 渲 <a>", () => {
        vi.useFakeTimers();
        let n = 0;
        const id = toast.err("fail", {
            ttl: 60_000,
            action: { label: "Retry", onClick: () => n++ },
        });
        expect(toast.toasts()[0].action?.label).toBe("Retry");
        toast.act(id);
        expect(n).toBe(1);
        expect(toast.toasts()).toHaveLength(0);

        toast.ok("queued", {
            ttl: 60_000,
            action: { label: "查看", href: "#/reader/t1" },
        });
        expect(toast.toasts()[0].action?.href).toBe("#/reader/t1");
    });

    it("dismiss：手动收条并清计时器（不复活）", () => {
        vi.useFakeTimers();
        const id = toast.ok("x", { ttl: 60_000 });
        toast.dismiss(id);
        expect(toast.toasts()).toHaveLength(0);
        vi.advanceTimersByTime(120_000);
        expect(toast.toasts()).toHaveLength(0);
    });

    it("常驻条：ttl=Infinity 不自动消，dismiss 可收", () => {
        vi.useFakeTimers();
        const id = toast.push({ kind: "ok", text: "sticky", ttl: Infinity });
        vi.advanceTimersByTime(120_000);
        expect(toast.toasts()).toHaveLength(1);
        toast.dismiss(id);
        expect(toast.toasts()).toHaveLength(0);
    });
});
