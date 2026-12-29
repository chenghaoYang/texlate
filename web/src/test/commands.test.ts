// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRoot } from "solid-js";
import {
    bindCommandKeys,
    commandSets,
    matches,
    provideCommands,
    type Command,
} from "../ui/commands";

const press = (init: KeyboardEventInit, target: EventTarget = document.body) =>
    target.dispatchEvent(
        new KeyboardEvent("keydown", {
            bubbles: true,
            cancelable: true,
            ...init,
        }),
    );

let stop: (() => void)[] = [];
const mount = (...sets: Command[][]) =>
    createRoot((dispose) => {
        stop.push(dispose);
        bindCommandKeys();
        for (const commands of sets) provideCommands(() => ({ commands }));
    });
afterEach(() => {
    for (const dispose of stop) dispose();
    stop = [];
    document.body.innerHTML = "";
});

describe("快捷键写法", () => {
    it("修饰键必须完全一致", () => {
        const e = new KeyboardEvent("keydown", { key: "z", metaKey: true });
        expect(matches(e, "⌘Z")).toBe(true);
        expect(matches(e, "⇧⌘Z")).toBe(false);
        expect(matches(e, "Z")).toBe(false);
    });

    it("问号这类要按住 Shift 的标点照常命中", () => {
        const e = new KeyboardEvent("keydown", { key: "?", shiftKey: true });
        expect(matches(e, "?")).toBe(true);
    });

    it("⌘+ 不必按住 Shift：同一个键打出来的是 =", () => {
        const e = new KeyboardEvent("keydown", { key: "=", metaKey: true });
        expect(matches(e, "⌘+")).toBe(true);
        expect(matches(e, "⌘-")).toBe(false);
    });

    it("回车与方向键用符号书写", () => {
        expect(
            matches(
                new KeyboardEvent("keydown", { key: "Enter", metaKey: true }),
                "⌘↩",
            ),
        ).toBe(true);
    });
});

describe("命令表", () => {
    it("后登记的命令先响应，撤下后还给原来的", () => {
        const page = vi.fn();
        const app = vi.fn();
        mount([{ id: "app", label: "全局", keys: "⌘S", run: app }]);
        mount([{ id: "page", label: "页面", keys: "⌘S", run: page }]);
        press({ key: "s", metaKey: true });
        expect(page).toHaveBeenCalledOnce();
        expect(app).not.toHaveBeenCalled();
        stop.pop()!();
        expect(commandSets()).toHaveLength(1);
        press({ key: "s", metaKey: true });
        expect(app).toHaveBeenCalledOnce();
    });

    it("在输入框里打字不触发单字母命令，也不抢撤销", () => {
        const run = vi.fn();
        mount([
            { id: "save", label: "稍后读", keys: "S", run },
            { id: "undo", label: "撤销", keys: "⌘Z", run },
            { id: "find", label: "查找", keys: "⌘K", run },
        ]);
        const input = document.createElement("input");
        document.body.append(input);
        press({ key: "s" }, input);
        press({ key: "z", metaKey: true }, input);
        expect(run).not.toHaveBeenCalled();
        press({ key: "k", metaKey: true }, input);
        expect(run).toHaveBeenCalledOnce();
    });

    it("焦点在按钮上时，空格与回车是按下它，不当快捷键", () => {
        const run = vi.fn();
        mount([
            { id: "peek", label: "速览", keys: "␣", run },
            { id: "send", label: "发送", keys: "⌘↩", run },
        ]);
        const button = document.createElement("button");
        document.body.append(button);
        expect(press({ key: " " }, button)).toBe(true);
        expect(run).not.toHaveBeenCalled();
        press({ key: "Enter", metaKey: true }, button);
        expect(run).toHaveBeenCalledOnce();
    });

    it("输入法组字期间一律不响应", () => {
        const run = vi.fn();
        mount([{ id: "open", label: "打开", keys: "↩", run }]);
        press({ key: "Enter", isComposing: true });
        expect(run).not.toHaveBeenCalled();
    });

    it("停用的命令不拦按键", () => {
        const run = vi.fn();
        mount([{ id: "undo", label: "撤销", keys: "⌘Z", disabled: true, run }]);
        expect(press({ key: "z", metaKey: true })).toBe(true);
        expect(run).not.toHaveBeenCalled();
    });
});
