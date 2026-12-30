// @vitest-environment jsdom
// 服务断开、界面更新、页面出错与文件拖入时，外壳该有的反应。

import { createSignal, ErrorBoundary, lazy, Suspense } from "solid-js";
import { render } from "solid-js/web";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    reload: vi.fn(),
    outdated: vi.fn(async () => false),
    refresh: vi.fn(async () => {}),
}));

vi.mock("../shell/freshness", async (original) => ({
    ...(await original<typeof import("../shell/freshness")>()),
    reloadApp: mocks.reload,
    outdated: mocks.outdated,
}));
vi.mock("../stores/tasks", () => ({ taskStore: { refresh: mocks.refresh } }));
vi.mock("../stores/settings", () => ({
    settingsStore: { refresh: mocks.refresh },
}));
vi.mock("../library/shelf", () => ({ loadShelf: mocks.refresh }));

const [up, setUp] = createSignal(true);
vi.mock("../api/reach", () => ({
    reachable: () => up(),
    reportUnreachable: vi.fn(),
}));

import ErrorFallback from "../components/ErrorFallback";
import ToastHost from "../components/ToastHost";
import { navigate, resetRouterForTest, route } from "../router";
import { watchConnection } from "../shell/connection";
import DropHint from "../shell/DropHint";
import { dragged, setDragged, takeFiles, waitingFiles } from "../shell/inbox";
import { sh } from "../shell/strings";
import { watchTitle } from "../shell/title";
import { toast } from "../stores/toastStore";

let dispose: (() => void) | undefined;
const mount = (view: Parameters<typeof render>[0]) => {
    dispose = render(view, document.body);
};
const text = () => document.body.textContent ?? "";
const settle = () => new Promise((next) => setTimeout(next, 0));

beforeEach(() => {
    window.location.hash = "#/";
    resetRouterForTest();
    setUp(true);
});
afterEach(() => {
    dispose?.();
    dispose = undefined;
    document.body.innerHTML = "";
    toast.clear();
    vi.clearAllMocks();
    vi.useRealTimers();
    mocks.outdated.mockResolvedValue(false);
});

describe("本机服务断开与恢复", () => {
    const watch = () =>
        mount(() => {
            watchConnection();
            return null;
        });

    it("断开时一直提示，恢复后说一声并重读公共数据", async () => {
        watch();
        setUp(false);
        expect(toast.toasts()).toMatchObject([
            { kind: "wait", text: sh.unreachable, ttl: Infinity },
        ]);
        expect(mocks.refresh).not.toHaveBeenCalled();
        setUp(true);
        await settle();
        expect(toast.toasts()).toMatchObject([
            { kind: "ok", text: sh.reconnected },
        ]);
        // 任务、设置与论文库
        expect(mocks.refresh).toHaveBeenCalledTimes(3);
        expect(mocks.reload).not.toHaveBeenCalled();
    });

    it("恢复后发现界面已经更新，由用户决定何时重新载入", async () => {
        mocks.outdated.mockResolvedValue(true);
        watch();
        setUp(false);
        setUp(true);
        await settle();
        const [notice] = toast.toasts();
        expect(notice!.text).toBe(sh.updated);
        expect(mocks.reload).not.toHaveBeenCalled();
        toast.act(notice!.id);
        expect(mocks.reload).toHaveBeenCalledOnce();
    });
});

describe("页面文件没有加载到", () => {
    /** 与构建工具一样：先派发事件，再把同一个错误抛给页面 */
    const openMissing = () => {
        const Page = lazy(async () => {
            const err = new TypeError("Importing a module script failed.");
            window.dispatchEvent(
                Object.assign(new Event("vite:preloadError"), { payload: err }),
            );
            throw err;
        });
        mount(() => (
            <ErrorBoundary
                fallback={(err, reset) => (
                    <ErrorFallback err={err} reset={reset} />
                )}
            >
                <Suspense>
                    <Page />
                </Suspense>
            </ErrorBoundary>
        ));
    };

    it("服务器上已是新版本时自动刷新一次，期间不显示错误", async () => {
        mocks.outdated.mockResolvedValue(true);
        openMissing();
        await settle();
        expect(mocks.reload).toHaveBeenCalledOnce();
        expect(text()).toContain(sh.broken.updating);
        expect(text()).not.toContain(sh.broken.title);
    });

    it("版本没有变时说明情况，不会反复刷新", async () => {
        openMissing();
        await settle();
        expect(mocks.reload).not.toHaveBeenCalled();
        expect(text()).toContain(sh.broken.title);
    });

    it("因为服务断开时，恢复后自动打开这一页", async () => {
        setUp(false);
        openMissing();
        await settle();
        expect(text()).toContain(sh.broken.offline);
        setUp(true);
        expect(mocks.reload).toHaveBeenCalledOnce();
    });
});

describe("页面自己出错", () => {
    it("能看到错误信息；服务恢复后重新来过，不刷新整个应用", async () => {
        let broken = true;
        const Page = () => {
            if (broken) throw new Error("没有拿到数据");
            return <p>正常内容</p>;
        };
        mount(() => (
            <ErrorBoundary
                fallback={(err, reset) => (
                    <ErrorFallback err={err} reset={reset} />
                )}
            >
                <Page />
            </ErrorBoundary>
        ));
        expect(text()).toContain("没有拿到数据");
        setUp(false);
        broken = false;
        setUp(true);
        expect(text()).toBe("正常内容");
        expect(mocks.reload).not.toHaveBeenCalled();
    });
});

describe("窗口标题", () => {
    it("跟着页面走；阅读页由阅读器自己写", () => {
        mount(() => {
            watchTitle();
            return null;
        });
        expect(document.title).toBe(`${sh.translate} · TeXlate`);
        navigate({ page: "atlas" });
        expect(document.title).toBe(`${sh.atlas} · TeXlate`);
        document.title = "42% · 某篇论文";
        navigate({ page: "reader", taskId: "t1" });
        expect(document.title).toBe("42% · 某篇论文");
        navigate({ page: "settings", section: "channels" });
        expect(document.title).toBe(`${sh.settings} · TeXlate`);
    });
});

describe("把文件拖到窗口上", () => {
    const drag = (type: string, types: string[], files: File[] = []) => {
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.assign(event, {
            dataTransfer: { types, files, items: files, dropEffect: "none" },
        });
        document.body.dispatchEvent(event);
        return event;
    };
    const pdf = () => new File(["%PDF"], "a.pdf");

    it("没有页面接手时提示数量，松开后交给翻译页", () => {
        navigate({ page: "atlas" });
        mount(() => <DropHint />);
        drag("dragover", ["Files"], [pdf(), pdf()]);
        expect(text()).toContain(sh.dropFiles(2));
        const drop = drag("drop", ["Files"], [pdf(), pdf()]);
        expect(drop.defaultPrevented).toBe(true);
        expect(text()).toBe("");
        expect(route()).toEqual({ page: "home" });
        expect(waitingFiles()).toHaveLength(2);
        expect(takeFiles()).toHaveLength(2);
        expect(waitingFiles()).toEqual([]);
    });

    it("页面已经接手，或拖的不是文件时，不出现", () => {
        mount(() => <DropHint />);
        const mine = (e: Event) => e.preventDefault();
        document.body.addEventListener("dragover", mine);
        drag("dragover", ["Files"], [pdf()]);
        expect(text()).toBe("");
        document.body.removeEventListener("dragover", mine);
        drag("dragover", ["text/plain"]);
        expect(text()).toBe("");
        expect(drag("drop", ["text/plain"]).defaultPrevented).toBe(false);
    });

    it("浏览器不肯说有几个时，不写数量", () => {
        mount(() => <DropHint />);
        drag("dragover", ["Files"]);
        expect(text()).toBe(sh.dropFiles(0));
    });

    it("Mac 应用会说有几个、几个能翻译；一个都不能时不接，也不留到下一次", () => {
        vi.useFakeTimers();
        mount(() => <DropHint />);
        const effect = (e: Event) => (e as DragEvent).dataTransfer!.dropEffect;
        setDragged({ files: 3, usable: 3 });
        expect(effect(drag("dragover", ["Files"]))).toBe("copy");
        expect(text()).toBe(sh.dropFiles(3));
        setDragged({ files: 3, usable: 2 });
        expect(text()).toBe(sh.dropSome(2));
        setDragged({ files: 3, usable: 0 });
        expect(text()).toBe(sh.dropNone);
        expect(effect(drag("dragover", ["Files"]))).toBe("none");
        vi.advanceTimersByTime(200);
        expect(dragged()).toBeUndefined();
    });

    it("页面里拖起的图片也带着文件，不算；放下以后照常接", () => {
        mount(() => <DropHint />);
        const say = (type: string) =>
            document.body.dispatchEvent(new Event(type, { bubbles: true }));
        say("dragstart");
        drag("dragover", ["Files"], [pdf()]);
        expect(text()).toBe("");
        say("dragend");
        drag("dragover", ["Files"], [pdf()]);
        expect(text()).toBe(sh.dropFiles(1));
        // 拖着的条目被撤下，没有 dragend
        say("dragstart");
        say("pointerdown");
        drag("dragover", ["Files"], [pdf()]);
        expect(text()).toBe(sh.dropFiles(1));
    });

    it("拖出窗口后提示随即消失", () => {
        vi.useFakeTimers();
        mount(() => <DropHint />);
        drag("dragover", ["Files"], [pdf()]);
        vi.advanceTimersByTime(200);
        expect(text()).toBe("");
    });
});

describe("提示条", () => {
    const host = () => document.querySelector<HTMLElement>(".toast-host")!;

    it("指针停在上面时不消失，移开后再留一会儿", () => {
        vi.useFakeTimers();
        mount(() => <ToastHost />);
        toast.ok("已移到「扩散模型」", { ttl: 1000 });
        host().dispatchEvent(new Event("pointerenter"));
        vi.advanceTimersByTime(60_000);
        expect(toast.toasts()).toHaveLength(1);
        host().dispatchEvent(new Event("pointerleave"));
        vi.advanceTimersByTime(900);
        expect(toast.toasts()).toHaveLength(1);
        vi.advanceTimersByTime(400);
        expect(toast.toasts()).toHaveLength(0);
    });

    it("消失的那条淡出之后才撤下，文字保持到最后", () => {
        vi.useFakeTimers();
        mount(() => <ToastHost />);
        const id = toast.err("没有连上渠道");
        toast.dismiss(id);
        expect(text()).toContain("没有连上渠道");
        vi.advanceTimersByTime(300);
        expect(text()).toBe("");
    });

    it("错误可以手动关掉，读屏会立即念出", () => {
        mount(() => <ToastHost />);
        toast.err("没有连上渠道");
        const alert = host().querySelector("[role='alert']")!;
        alert.querySelector<HTMLButtonElement>(".toast-close")!.click();
        expect(toast.toasts()).toEqual([]);
    });
});
