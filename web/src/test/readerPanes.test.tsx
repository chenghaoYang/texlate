// @vitest-environment jsdom
// 左右两栏的比例和 PDF 抽屉的宽度：拖动、按键、双击都能改，松手后才记下，下次打开还在。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot } from "solid-js";
import Divider, { recallSplit } from "../reader/panes/Divider";
import DrawerEdge, {
    createDrawerSize,
    drawerWidth,
    thumbWidth,
    USUAL,
    type DrawerSize,
} from "../reader/panes/DrawerEdge";
import { createNavController } from "../reader/state/navController";
import type { ReaderStore } from "../reader/state/readerStore";
import { $$ } from "./_dom";
import { mountToBody, unmountLast } from "./helpers";

const SPLIT = "texlate.reader.splitPct";
const DRAWER = "texlate.reader.sideWidth";

const at = (type: string, clientX = 0) =>
    new PointerEvent(type, { bubbles: true, clientX, pointerId: 1 });
const key = (name: string, shiftKey = false) =>
    new KeyboardEvent("keydown", { key: name, shiftKey, bubbles: true });

beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: 1200,
    });
});
afterEach(() => {
    unmountLast();
    vi.useRealTimers();
});

describe("两栏之间的分界线", () => {
    const store = {
        taskId: () => "t_split",
        info: () => null,
        view: () => "loading",
        mode: () => "split",
        active: () => "original",
        syncing: () => true,
        swapped: () => false,
        handles: () => ({}),
        paneVisible: () => true,
    } as unknown as ReaderStore;

    function open() {
        const row = document.createElement("div");
        row.getBoundingClientRect = () => ({ left: 0, width: 1000 }) as DOMRect;
        const nav = createRoot((dispose) => {
            const made = createNavController(store);
            recallSplit(made);
            mountToBody(() => (
                <Divider store={store} nav={made} row={() => row as never} />
            ));
            return Object.assign(made, { dispose });
        });
        return { nav, bar: $$(".pane-divider")[0]! };
    }

    it("拖着的时候不记，松手记一次；这期间 PDF 不重排", () => {
        const { nav, bar } = open();
        const keep = vi.spyOn(Storage.prototype, "setItem");
        bar.dispatchEvent(at("pointerdown", 500));
        expect(nav.dividerDragging()).toBe(true);
        bar.dispatchEvent(at("pointermove", 300));
        bar.dispatchEvent(at("pointermove", 400));
        expect(nav.splitPct()).toBeCloseTo(0.4);
        expect(keep).not.toHaveBeenCalled();

        bar.dispatchEvent(at("pointerup", 400));
        bar.dispatchEvent(at("lostpointercapture", 400));
        expect(nav.dividerDragging()).toBe(false);
        expect(keep).toHaveBeenCalledOnce();
        expect(Number(localStorage.getItem(SPLIT))).toBeCloseTo(0.4);

        // 松手以后再动不算
        bar.dispatchEvent(at("pointermove", 700));
        expect(nav.splitPct()).toBeCloseTo(0.4);
        keep.mockRestore();
        nav.dispose();
    });

    it("双击和 Home 键回到一半", () => {
        localStorage.setItem(SPLIT, "0.3");
        const { nav, bar } = open();
        expect(nav.splitPct()).toBeCloseTo(0.3);
        bar.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
        expect(nav.splitPct()).toBe(0.5);
        expect(localStorage.getItem(SPLIT)).toBe("0.5");
        bar.dispatchEvent(key("ArrowRight", true));
        bar.dispatchEvent(key("Home"));
        expect(nav.splitPct()).toBe(0.5);
        nav.dispose();
    });
});

describe("PDF 抽屉的宽度", () => {
    function open() {
        let size!: DrawerSize;
        mountToBody(() => {
            size = createDrawerSize();
            return <DrawerEdge size={size} />;
        });
        const bars = $$(".rd-drawer-edge");
        return { size, bar: bars[bars.length - 1]! };
    }

    it("有上下限，最多占窗口的六成；小样跟着抽屉变", () => {
        expect(drawerWidth(120, 1200)).toBe(200);
        expect(drawerWidth(640, 1200)).toBe(520);
        expect(drawerWidth(600, 700)).toBe(420);
        expect(drawerWidth(240, 300)).toBe(180);
        expect(thumbWidth(USUAL)).toBe(132);
        expect(thumbWidth(520)).toBe(360);
        expect(thumbWidth(180)).toBe(120);
    });

    it("拖动时宽度跟手，松手才记下，小样等停下来再换", () => {
        localStorage.setItem(DRAWER, "380");
        const { size, bar } = open();
        expect(size.now()).toBe(380);
        expect(bar.getAttribute("aria-valuenow")).toBe("380");

        bar.dispatchEvent(at("pointerdown", 380));
        bar.dispatchEvent(at("pointermove", 460));
        expect(size.now()).toBe(460);
        expect(bar.classList.contains("held")).toBe(true);
        expect(localStorage.getItem(DRAWER)).toBe("380");
        expect(size.thumb()).toBe(300);

        bar.dispatchEvent(at("pointermove", 900));
        bar.dispatchEvent(at("pointerup", 900));
        expect(size.now()).toBe(520);
        expect(bar.classList.contains("held")).toBe(false);
        expect(localStorage.getItem(DRAWER)).toBe("520");
        vi.advanceTimersByTime(120);
        expect(size.thumb()).toBe(360);
    });

    it("方向键一次一小步，按住 Shift 一大步，双击和 Home 键还原", () => {
        const { size, bar } = open();
        expect(size.now()).toBe(USUAL);
        bar.dispatchEvent(key("ArrowRight", true));
        bar.dispatchEvent(key("ArrowLeft"));
        expect(size.now()).toBe(USUAL + 24);
        expect(localStorage.getItem(DRAWER)).toBe(String(USUAL + 24));
        bar.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
        expect(size.now()).toBe(USUAL);
        bar.dispatchEvent(key("ArrowRight"));
        bar.dispatchEvent(key("Home"));
        expect(size.now()).toBe(USUAL);
    });

    it("窗口变窄时抽屉跟着让，记着的宽度不动", () => {
        localStorage.setItem(DRAWER, "460");
        const { size } = open();
        Object.defineProperty(window, "innerWidth", {
            configurable: true,
            value: 600,
        });
        window.dispatchEvent(new Event("resize"));
        expect(size.now()).toBe(360);
        expect(localStorage.getItem(DRAWER)).toBe("460");
    });
});
