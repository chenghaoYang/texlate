// modal —— 模态对话框的开合：打开时占住焦点，关掉后焦点回到原处。

import { onCleanup, onMount } from "solid-js";

/** 须在组件内调用。first 给出打开后焦点放在哪里，不给就由浏览器定 */
export function holdModal(
    dialog: () => HTMLDialogElement,
    first?: () => HTMLElement | undefined,
): void {
    const before = document.activeElement as HTMLElement | null;
    onMount(() => {
        const el = dialog();
        // jsdom 没有 showModal
        if (typeof el.showModal === "function") el.showModal();
        else el.setAttribute("open", "");
        first?.()?.focus({ preventScroll: true });
    });
    onCleanup(() => {
        const el = dialog();
        if (el.open) el.close?.();
        before?.focus?.({ preventScroll: true });
    });
}
