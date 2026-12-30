// 在 jsdom 里像用户那样操作页面：按键、输入、按名字点按钮。
import { flush } from "./_taskkit";

// jsdom 不做布局，滚动与浮层只留下能调用的壳
Element.prototype.scrollIntoView ??= () => {};
HTMLElement.prototype.showPopover ??= () => {};
HTMLElement.prototype.hidePopover ??= () => {};

export const $$ = <T extends HTMLElement = HTMLElement>(css: string) => [
    ...document.body.querySelectorAll<T>(css),
];
export const text = (el: Element | null | undefined) =>
    el?.textContent?.replace(/\s+/g, " ").trim() ?? "";

/** 在当前焦点上按键 */
export function press(key: string, held: KeyboardEventInit = {}) {
    (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent("keydown", {
            key,
            bubbles: true,
            cancelable: true,
            ...held,
        }),
    );
}
export async function type(css: string, value: string) {
    const input = $$<HTMLInputElement>(css)[0];
    input.focus();
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();
}
const named = (name: string, root: ParentNode) =>
    [
        ...root.querySelectorAll<HTMLElement>(
            "button, a, [role=menuitem], label",
        ),
    ].find(
        (each) =>
            each.getAttribute("aria-label") === name ||
            text(each.querySelector(":scope > span")) === name ||
            text(each) === name,
    );
/** 按名字点一个按钮、链接或菜单项；机器忙时它晚一点才出现，等一等 */
export async function choose(name: string, root: ParentNode = document.body) {
    let el = named(name, root);
    for (let turn = 0; !el && turn < 50; turn++) {
        await flush();
        el = named(name, root);
    }
    if (!el) throw new Error(`没有叫「${name}」的按钮`);
    el.dispatchEvent(new PointerEvent("pointerenter"));
    await flush();
    el.click();
    await flush();
    await flush();
}
