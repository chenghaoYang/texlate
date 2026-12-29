// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { createLine } from "../stores/line";
import { toast } from "../stores/toastStore";
import {
    canRedo,
    canUndo,
    clearUndo,
    did,
    perform,
    redo,
    undo,
} from "../stores/undo";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

afterEach(() => {
    clearUndo();
    toast.clear();
});

describe("撤销栈", () => {
    it("提示条消失后仍能撤销，再重做", async () => {
        const back = vi.fn();
        const again = vi.fn();
        did({ label: "移到「推理」", undo: back, redo: again });
        toast.clear();
        expect(undo()).toBe(true);
        await vi.waitFor(() => expect(canRedo()).toBe(true));
        expect(back).toHaveBeenCalledOnce();
        expect(canUndo()).toBe(false);
        expect(redo()).toBe(true);
        await vi.waitFor(() => expect(again).toHaveBeenCalledOnce());
        expect(canUndo()).toBe(true);
    });

    it("撤销失败时保留这一步并说明原因", async () => {
        did({
            label: "移走",
            undo: () => Promise.reject(new Error("网络断开")),
            redo: () => {},
        });
        undo();
        await vi.waitFor(() =>
            expect(toast.toasts().some((x) => x.kind === "err")).toBe(true),
        );
        expect(canUndo()).toBe(true);
    });

    it("点提示条撤销的是那一步，不是最近一步", async () => {
        const first = vi.fn();
        const second = vi.fn();
        did({ label: "甲", undo: first, redo: () => {} });
        did({ label: "乙", undo: second, redo: () => {} });
        toast.act(toast.toasts()[0].id);
        await vi.waitFor(() => expect(first).toHaveBeenCalledOnce());
        expect(second).not.toHaveBeenCalled();
    });

    it("撤销之后的提示可以重做，多步能一路重做回来", async () => {
        const seen: string[] = [];
        const step = (name: string) => ({
            label: name,
            key: "move",
            undo: () => void seen.push(`-${name}`),
            redo: () => void seen.push(`+${name}`),
        });
        did(step("甲"));
        did(step("乙"));
        undo();
        await vi.waitFor(() => expect(seen).toEqual(["-乙"]));
        undo();
        await vi.waitFor(() => expect(seen).toEqual(["-乙", "-甲"]));
        toast.act(toast.toasts()[0].id);
        await vi.waitFor(() => expect(seen.at(-1)).toBe("+甲"));
        await vi.waitFor(() => expect(canUndo()).toBe(true));
        expect(canRedo()).toBe(true);
        redo();
        await vi.waitFor(() => expect(seen.at(-1)).toBe("+乙"));
        expect(canRedo()).toBe(false);
    });

    it("提示条上的按钮不会按了没反应：那一步作废时提示条一起收起", async () => {
        const step = (label: string) => ({
            label,
            undo: () => {},
            redo: () => {},
        });
        const shown = () => toast.toasts().map((x) => x.text);
        did(step("甲"));
        undo();
        // 用快捷键撤销之后，原来的「撤销」不再留着
        await vi.waitFor(() => expect(shown()).toEqual(["已撤销：甲"]));
        redo();
        await vi.waitFor(() => expect(shown()).toEqual(["甲"]));
        undo();
        await vi.waitFor(() => expect(shown()).toEqual(["已撤销：甲"]));
        // 做了新的事，撤销掉的不能再重做
        did(step("乙"));
        expect(shown()).toEqual(["乙"]);
        expect(canRedo()).toBe(false);
    });

    it("一秒内对同一批对象连着做的同类操作，一次撤销、一次重做", async () => {
        vi.useFakeTimers();
        const seen: string[] = [];
        const step = (name: string, merge = "tag:甲") => ({
            label: name,
            merge,
            undo: () => void seen.push(`-${name}`),
            redo: () => void seen.push(`+${name}`),
        });
        did(step("一"));
        vi.advanceTimersByTime(600);
        did(step("二"));
        vi.advanceTimersByTime(600);
        did(step("三"));
        undo();
        await vi.advanceTimersByTimeAsync(0);
        expect(seen).toEqual(["-三", "-二", "-一"]);
        expect(canUndo()).toBe(false);
        redo();
        await vi.advanceTimersByTimeAsync(0);
        expect(seen.slice(3)).toEqual(["+一", "+二", "+三"]);
        vi.useRealTimers();
    });

    it("隔得久、换了对象或没写 merge 的各算一步", () => {
        vi.useFakeTimers();
        const step = (merge?: string) => ({
            label: "贴标签",
            merge,
            undo: () => {},
            redo: () => {},
        });
        did(step("tag:甲"));
        vi.advanceTimersByTime(1000);
        did(step("tag:甲"));
        did(step("tag:乙"));
        did(step());
        did(step());
        let steps = 0;
        while (undo()) steps += 1;
        expect(steps).toBe(5);
        vi.useRealTimers();
    });

    it("内容已经永久删除时丢掉这一步，更早的还能撤销", async () => {
        const first = vi.fn();
        did({ label: "甲", undo: first, redo: () => {} });
        did({
            label: "乙",
            undo: () => Promise.reject(new ApiError(404, "没有这篇")),
            redo: () => {},
        });
        undo();
        await vi.waitFor(() =>
            expect(toast.toasts().at(-1)?.text).toContain("已经永久删除"),
        );
        expect(canRedo()).toBe(false);
        undo();
        await vi.waitFor(() => expect(first).toHaveBeenCalledOnce());
    });

    it("重做没成功时，还能再重做", async () => {
        const again = vi.fn().mockRejectedValueOnce(new Error("没有连上"));
        did({ label: "移动", undo: () => {}, redo: again });
        undo();
        redo();
        await vi.waitFor(() =>
            expect(toast.toasts().some((x) => x.kind === "err")).toBe(true),
        );
        expect(canUndo()).toBe(false);
        redo();
        await vi.waitFor(() => expect(again).toHaveBeenCalledTimes(2));
        expect(canUndo()).toBe(true);
    });

    it("没有操作时不响应", () => {
        expect(undo()).toBe(false);
        expect(redo()).toBe(false);
    });
});

describe("边做边登记", () => {
    /** 界面上的值立刻变，写入排队，由 answer 决定写没写成 */
    const open = () => {
        const line = createLine();
        const waiting: ((ok: boolean) => void)[] = [];
        const wrote: string[] = [];
        let shown = "甲";
        const set = async (value: string) => {
            const before = shown;
            shown = value;
            const write = () =>
                new Promise<void>((resolve, reject) =>
                    waiting.push((ok) => {
                        if (ok) wrote.push(value);
                        if (ok) resolve();
                        else reject(new Error("没有连上"));
                    }),
                );
            await line(write).catch((cause: unknown) => {
                if (shown === value) shown = before;
                throw cause;
            });
        };
        const rename = (to: string, from = shown) =>
            perform({
                label: `改成${to}`,
                key: "name",
                queued: true,
                undo: () => set(from),
                redo: () => set(to),
            });
        const answer = async (...results: boolean[]) => {
            for (const ok of results) {
                await vi.waitFor(() => expect(waiting.length).toBeTruthy());
                waiting.shift()!(ok);
            }
            await new Promise((done) => setTimeout(done));
        };
        return { rename, answer, wrote, shown: () => shown };
    };

    it("还没写完就能撤销，写入按做的先后到", async () => {
        const { rename, answer, wrote, shown } = open();
        void rename("乙");
        expect(canUndo()).toBe(true);
        expect(toast.toasts().at(-1)?.text).toBe("改成乙");
        undo();
        expect(shown()).toBe("甲");
        expect(canRedo()).toBe(true);
        await answer(true, true);
        expect(wrote).toEqual(["乙", "甲"]);
        expect(shown()).toBe("甲");
    });

    it("连着撤销几步，界面当场退到头", async () => {
        const { rename, answer, wrote, shown } = open();
        void rename("乙");
        void rename("丙");
        undo();
        undo();
        expect(shown()).toBe("甲");
        await answer(true, true, true, true);
        expect(wrote).toEqual(["乙", "丙", "乙", "甲"]);
    });

    it("没写成的不留在栈里，也不留下说它做成了的提示", async () => {
        const { rename, answer } = open();
        const result = rename("乙");
        await answer(false);
        expect(await result).toBe(false);
        expect(canUndo()).toBe(false);
        expect(toast.toasts().map((x) => x.text)).toEqual(["没有连上"]);
    });

    it("会自己排队的才当场开始；其余的等这一步上次写完", async () => {
        const seen: string[] = [];
        let done = () => {};
        void perform({
            label: "停止",
            undo: () => void seen.push("接着译"),
            redo: () => {
                seen.push("停止");
                return new Promise<void>((go) => (done = go));
            },
        });
        undo();
        await new Promise((go) => setTimeout(go));
        expect(seen).toEqual(["停止"]);
        done();
        await vi.waitFor(() => expect(seen).toEqual(["停止", "接着译"]));
    });
});
