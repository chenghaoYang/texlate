// window —— 网页顶部就是窗口的标题栏：最上面一条和带 data-window-drag 的空白处可以
// 拖动窗口，双击按系统设置缩放或最小化。这里还同步全屏、激活、外观与输入状态。

import { createEffect, createSignal, onCleanup } from "solid-js";
import { interfaceScheme, uiPalette, uiTheme } from "../theme/preferences";
import { inMac, onMac, tell } from "./native";

/** 这些元素自己要接收点击或拖动，不算标题栏空白处 */
const CONTROLS =
    "a, button, input, select, textarea, label, summary, [contenteditable], [draggable='true'], [role='button'], [role='tab'], [role='slider'], [role='separator']";

/** 页面没有自己的顶栏时，最上面这一条仍然抓得住窗口 */
const STRIP = 28;

export const isTitleBar = (e: MouseEvent): boolean =>
    e.target instanceof Element &&
    !e.target.closest(CONTROLS) &&
    (!!e.target.closest("[data-window-drag]") ||
        (e.clientY < STRIP && !e.target.closest("dialog")));

const editable = (target: EventTarget | null): boolean =>
    target instanceof HTMLElement &&
    (target.isContentEditable ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLInputElement &&
            !/^(button|checkbox|radio|range|submit|reset|color|file)$/.test(
                target.type,
            )));

const [fullscreen, setFullscreen] = createSignal(false);
export { fullscreen };

/** 挂在应用外壳上一次；在浏览器里什么也不做 */
export function bindWindow(root: HTMLElement): void {
    if (!inMac()) return;

    const down = (e: MouseEvent) => {
        if (e.button !== 0 || !isTitleBar(e)) return;
        // 不让按下变成选字；窗口的移动由系统接管
        e.preventDefault();
        void tell(e.detail === 2 ? "titleDoubleClick" : "drag");
    };
    const active = () => {
        root.toggleAttribute("data-inactive", !document.hasFocus());
    };
    let typing: boolean | undefined;
    const report = (focus: EventTarget | null) => {
        const on = editable(focus);
        if (on === typing) return;
        typing = on;
        void tell("typing", { on });
    };
    // 失焦事件的 relatedTarget 是接下来的焦点
    const moved = (e: FocusEvent) =>
        report(e.type === "focusin" ? e.target : e.relatedTarget);
    // 输入框连同焦点一起撤下时（如改完名字按回车），WebKit 不发失焦事件，松开时再看一眼
    const check = () => report(document.activeElement);
    const off = onMac((event) => {
        if (event.type === "fullscreen") setFullscreen(event.on);
    });
    window.addEventListener("mousedown", down);
    window.addEventListener("focus", active);
    window.addEventListener("blur", active);
    window.addEventListener("focusin", moved);
    window.addEventListener("focusout", moved);
    window.addEventListener("keyup", check, true);
    window.addEventListener("pointerup", check, true);
    active();
    check();

    createEffect(() => {
        root.toggleAttribute("data-fullscreen", fullscreen());
    });
    // 换色板或明暗之后，根节点上的底色才是新的
    createEffect(() => {
        uiPalette.get();
        interfaceScheme();
        const scheme = uiTheme.get();
        void tell("look", {
            scheme,
            paper: getComputedStyle(root).getPropertyValue("--paper").trim(),
        });
    });
    onCleanup(() => {
        off();
        window.removeEventListener("mousedown", down);
        window.removeEventListener("focus", active);
        window.removeEventListener("blur", active);
        window.removeEventListener("focusin", moved);
        window.removeEventListener("focusout", moved);
        window.removeEventListener("keyup", check, true);
        window.removeEventListener("pointerup", check, true);
    });
}
