// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { toast } from "../stores/toastStore";
import { canRedo, canUndo, clearUndo, did, redo, undo } from "../stores/undo";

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
        await vi.waitFor(() => expect(canUndo()).toBe(true));
        expect(again).toHaveBeenCalledOnce();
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

    it("没有操作时不响应", () => {
        expect(undo()).toBe(false);
        expect(redo()).toBe(false);
    });
});
