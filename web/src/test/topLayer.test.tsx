// @vitest-environment jsdom
// 对话框开着时，它外面的东西都点不动。提示条、菜单和小面板因此要画进最上面那个对话框里，
// 跟着它开合；点暗处只收最上面的一层。

import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Dialog from "../components/Dialog";
import ToastHost from "../components/ToastHost";
import { toast } from "../stores/toastStore";
import { MenuHost, showMenu } from "../ui/menu";
import Popover from "../ui/Popover";
import Sheet from "../ui/Sheet";
import { all, button, flush, q } from "./_settingspage";
import { mountToBody } from "./helpers";

/** 画在哪一层：对话框的名字，或「页面」 */
const layerOf = (selector: string): string =>
    q(selector)!.closest("dialog")?.getAttribute("aria-label") ?? "页面";
const press = (target: Element) =>
    target.dispatchEvent(new Event("pointerdown", { bubbles: true }));

/** 一页内容、一个面板，以及从面板里再打开的确认框 */
function mount() {
    const [sheet, setSheet] = createSignal(false);
    const [confirm, setConfirm] = createSignal(false);
    const [pop, setPop] = createSignal(false);
    mountToBody(() => (
        <>
            <button onClick={() => setSheet(true)}>速览</button>
            <Sheet open={sheet()} onClose={() => setSheet(false)} label="速览">
                <button onClick={(e) => showMenu(e.currentTarget, menu)}>
                    更多
                </button>
            </Sheet>
            <Dialog
                open={confirm()}
                onClose={() => setConfirm(false)}
                ariaLabel="确认"
            >
                删除？
            </Dialog>
            <Popover
                open={pop()}
                onClose={() => setPop(false)}
                anchor={() => document.body}
                label="新建分组"
            >
                <input
                    aria-label="名字"
                    onKeyDown={(e) => e.stopPropagation()}
                />
            </Popover>
            <ToastHost />
            <MenuHost />
        </>
    ));
    return { sheet, setSheet, confirm, setConfirm, pop, setPop };
}
const run = vi.fn();
const menu = [{ label: "从头重写", run }];

/** jsdom 没有 popover；记下每次弹出时在哪一层，收起时照浏览器那样发 toggle */
const shown: string[] = [];
beforeEach(() => {
    shown.length = 0;
    HTMLElement.prototype.showPopover = function showPopover() {
        shown.push(
            this.closest("dialog")?.getAttribute("aria-label") ?? "页面",
        );
    };
    HTMLElement.prototype.hidePopover = function hidePopover() {
        this.dispatchEvent(
            Object.assign(new Event("toggle"), { newState: "closed" }),
        );
    };
});
afterEach(() => {
    const proto = HTMLElement.prototype as Partial<HTMLElement>;
    delete proto.showPopover;
    delete proto.hidePopover;
    vi.useRealTimers();
    toast.clear();
    run.mockReset();
});

describe("提示条", () => {
    it("画进最后打开的对话框，一层层关掉后回到页面，正在显示的那条不丢", async () => {
        const { setSheet, setConfirm } = mount();
        toast.ok("已加入稍后读");
        expect(layerOf(".toast")).toBe("页面");
        const row = q(".toast")!;
        setSheet(true);
        expect(layerOf(".toast")).toBe("速览");
        setConfirm(true);
        expect(layerOf(".toast")).toBe("确认");
        setConfirm(false);
        await flush();
        expect(layerOf(".toast")).toBe("速览");
        setSheet(false);
        expect(layerOf(".toast")).toBe("页面");
        expect(q(".toast")).toBe(row);
        // 每换一层，浏览器都会把它收起来，要重新弹出
        expect(shown).toEqual(["页面", "速览", "确认", "速览", "页面"]);
    });

    it("面板开着时照样能撤销", () => {
        const { setSheet, sheet } = mount();
        setSheet(true);
        const undo = vi.fn();
        toast.ok("已加入稍后读", { action: { label: "撤销", onClick: undo } });
        press(button("撤销"));
        button("撤销").click();
        expect(undo).toHaveBeenCalledOnce();
        expect(sheet()).toBe(true);
    });

    it("只是底下那层关了，上面的不动", () => {
        const { setSheet, setConfirm } = mount();
        setSheet(true);
        setConfirm(true);
        shown.length = 0;
        setSheet(false);
        expect(layerOf(".toast-host")).toBe("确认");
        expect(shown).toEqual([]);
    });

    it("焦点停在它的按钮上时关掉面板，照样到点消失", () => {
        vi.useFakeTimers();
        const { setSheet } = mount();
        setSheet(true);
        toast.ok("已加入稍后读", {
            ttl: 1000,
            action: { label: "撤销", onClick: () => {} },
        });
        button("撤销").focus();
        vi.advanceTimersByTime(5000);
        expect(toast.toasts()).toHaveLength(1);
        // WebKit 撤下有焦点的元素时不发失焦事件，jsdom 也不发
        setSheet(false);
        vi.advanceTimersByTime(5000);
        expect(toast.toasts()).toEqual([]);
    });

    it("焦点跟着一条提示条撤下以后，剩下的照样到点消失", () => {
        vi.useFakeTimers();
        mount();
        toast.ok("移动了一篇", { ttl: 1000 });
        toast.ok("删除了一篇", {
            ttl: 1000,
            action: { label: "撤销", onClick: () => {} },
        });
        button("撤销").focus();
        button("撤销").click();
        vi.advanceTimersByTime(5000);
        expect(toast.toasts()).toEqual([]);
    });
});

describe("菜单", () => {
    it("从面板里弹出的画在面板里，点得到", () => {
        const { setSheet } = mount();
        setSheet(true);
        button("更多").click();
        expect(layerOf(".ui-menu")).toBe("速览");
        q(".ui-menu button")!.click();
        expect(run).toHaveBeenCalledOnce();
        expect(q(".ui-menu")).toBeNull();
    });

    it("开着时点面板外面的暗处，只收菜单，再点才关面板", async () => {
        const { setSheet, sheet } = mount();
        setSheet(true);
        button("更多").click();
        press(q("dialog")!);
        await flush();
        expect(q(".ui-menu")).toBeNull();
        expect(sheet()).toBe(true);
        press(q("dialog")!);
        await flush();
        expect(sheet()).toBe(false);
    });

    it("它所在的面板关了，菜单也跟着收起", () => {
        const { setSheet } = mount();
        setSheet(true);
        button("更多").click();
        setSheet(false);
        expect(all(".ui-menu")).toEqual([]);
    });
});

describe("小面板", () => {
    it("面板开着时从菜单栏打开的，画在面板上面；点暗处只收它", async () => {
        const { setSheet, sheet, setPop } = mount();
        setSheet(true);
        setPop(true);
        expect(layerOf(".ui-popover")).toBe("速览");
        // 收起由浏览器做；这一下不能再传给底下的面板
        press(q("dialog")!);
        await flush();
        expect(sheet()).toBe(true);
    });

    /** 在它的输入框里按 Esc；返回浏览器还会不会接着做它那一份 */
    const escape = (init: KeyboardEventInit = {}) =>
        q(".ui-popover input")!.dispatchEvent(
            new KeyboardEvent("keydown", {
                key: "Escape",
                bubbles: true,
                cancelable: true,
                ...init,
            }),
        );

    it("画在对话框里时，按 Esc 只收它，不让浏览器连对话框一起关掉", () => {
        const { setSheet, sheet, setPop, pop } = mount();
        setSheet(true);
        setPop(true);
        expect(escape()).toBe(false);
        expect(pop()).toBe(false);
        expect(sheet()).toBe(true);
    });

    it("用 Esc 取消候选词时，它还开着", () => {
        const { setSheet, setPop, pop } = mount();
        setSheet(true);
        setPop(true);
        expect(escape({ isComposing: true })).toBe(true);
        expect(pop()).toBe(true);
    });

    it("画在页面上时，Esc 由浏览器收起它", () => {
        const { setPop } = mount();
        setPop(true);
        expect(escape()).toBe(true);
    });

    it("开着时又打开了对话框，就收起来", () => {
        const { setPop, pop, setConfirm } = mount();
        setPop(true);
        expect(layerOf(".ui-popover")).toBe("页面");
        setConfirm(true);
        expect(pop()).toBe(false);
    });
});
