// @vitest-environment jsdom
// 对话框：怎样关、什么时候不让关、关上之后焦点回哪里；确认框退场时仍写着刚才的字。

import { createSignal, For } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import Dialog, { ConfirmDialog } from "../components/Dialog";
import { button, flush, q, waiting } from "./_settingspage";
import { mountToBody } from "./helpers";

const dialog = () => q<HTMLDialogElement>("dialog");
/** 按 Esc 时浏览器给对话框发的事件；没有被拦下就会直接关掉 */
const escape = () => {
    const e = new Event("cancel", { cancelable: true });
    dialog()!.dispatchEvent(e);
    return e;
};
/** 按下与松开可以不在同一处 */
const click = (down: Element, up: Element = down) => {
    down.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    up.dispatchEvent(new MouseEvent("click", { bubbles: true }));
};

describe("关闭", () => {
    function mount(more: { busy?: boolean; form?: boolean } = {}) {
        const onClose = vi.fn();
        mountToBody(() => (
            <Dialog open onClose={onClose} ariaLabel="试" {...more}>
                <p>可以选中的字</p>
            </Dialog>
        ));
        return onClose;
    }

    it("Esc 与点外面都等于取消，由调用方决定关不关", () => {
        const onClose = mount();
        expect(escape().defaultPrevented).toBe(true);
        click(dialog()!);
        expect(onClose).toHaveBeenCalledTimes(2);
        expect(dialog()!.open).toBe(true);
    });

    it("在里面按下、拖到外面才松手，是在选字，不关", () => {
        const onClose = mount();
        click(q("dialog p")!, dialog()!);
        expect(onClose).not.toHaveBeenCalled();
    });

    it("正在填的表单点外面不关，Esc 仍然能关", () => {
        const onClose = mount({ form: true });
        click(dialog()!);
        expect(onClose).not.toHaveBeenCalled();
        escape();
        expect(onClose).toHaveBeenCalledOnce();
    });

    it("正在做不能中断的事时，怎样都不关", () => {
        const onClose = mount({ busy: true });
        expect(escape().defaultPrevented).toBe(true);
        click(dialog()!);
        expect(onClose).not.toHaveBeenCalled();
    });
});

it("打开时焦点放在指定的地方，关上后回到原来那里", async () => {
    const [open, setOpen] = createSignal(false);
    let field!: HTMLInputElement;
    mountToBody(() => (
        <>
            <button onClick={() => setOpen(true)}>打开</button>
            <Dialog
                open={open()}
                onClose={() => setOpen(false)}
                ariaLabel="试"
                first={() => field}
            >
                <button>别的</button>
                <input ref={(el) => (field = el)} />
            </Dialog>
        </>
    ));
    button("打开").focus();
    button("打开").click();
    expect(document.activeElement).toBe(field);
    escape();
    await flush();
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(button("打开"));
});

it("打开它的那个按钮被这件事删掉了，关上后停在后面最近的一个上", async () => {
    const [papers, setPapers] = createSignal(["甲", "乙", "丙"]);
    const [target, setTarget] = createSignal<string>();
    mountToBody(() => (
        <main>
            <For each={papers()}>
                {(name) => (
                    <button onClick={() => setTarget(name)}>{name}</button>
                )}
            </For>
            <ConfirmDialog
                open={!!target()}
                title="删除？"
                description=""
                confirmLabel="删除"
                onConfirm={() => {
                    setPapers((all) => all.filter((it) => it !== target()));
                    setTarget(undefined);
                }}
                onCancel={() => setTarget(undefined)}
            />
        </main>
    ));
    button("乙").focus();
    button("乙").click();
    button("删除").click();
    await flush();
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(button("丙"));
});

it("确认框的内容随着关上一起清空时，退场期间仍是原来的字", async () => {
    // 退场动画放到一半：由测试决定什么时候放完
    let end!: () => void;
    const finished = new Promise<void>((resolve) => (end = resolve));
    const animate = vi.fn(() => ({ finished, cancel: () => {} }));
    Element.prototype.animate = animate as never;
    const [target, setTarget] = createSignal<string | undefined>("DeepSeek");
    const onCancel = vi.fn(() => setTarget(undefined));
    mountToBody(() => (
        <ConfirmDialog
            open={!!target()}
            title={`删除“${target() ?? ""}”？`}
            description={target() ? "密钥找不回来。" : ""}
            confirmLabel="删除"
            onConfirm={() => {}}
            onCancel={onCancel}
        />
    ));
    escape();
    expect(onCancel).toHaveBeenCalledOnce();
    expect(dialog()!.textContent).toContain("删除“DeepSeek”？密钥找不回来。");
    end();
    await flush();
    expect(dialog()).toBeNull();
    delete (Element.prototype as Partial<Element>).animate;
});

it("没有做成的原因写在按钮上面；做的时候两个按钮都不能再点，焦点仍停在上面", () => {
    const [busy, setBusy] = createSignal(false);
    const [error, setError] = createSignal("");
    const onConfirm = vi.fn(() => setBusy(true));
    const onCancel = vi.fn();
    mountToBody(() => (
        <ConfirmDialog
            open
            title="删除？"
            description=""
            confirmLabel="删除"
            busy={busy()}
            error={error()}
            onConfirm={onConfirm}
            onCancel={onCancel}
        />
    ));
    const cancel = q<HTMLButtonElement>("dialog .btn-ghost")!;
    button("删除").click();
    expect([button("删除"), cancel].map(waiting)).toEqual([true, true]);
    button("删除").click();
    cancel.click();
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onCancel).not.toHaveBeenCalled();
    setBusy(false);
    setError("没有删掉：磁盘满了");
    const alert = q("dialog [role=alert]")!;
    expect(alert.textContent).toBe("没有删掉：磁盘满了");
    expect(
        alert.compareDocumentPosition(button("删除")) &
            Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
});
