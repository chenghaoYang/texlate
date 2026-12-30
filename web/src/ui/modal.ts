// modal —— 模态对话框的开合，以及此刻最上面的是哪一层。
//
// 对话框开着时，它外面的东西全都点不动，放进浏览器的顶层也只是看得见。所以提示条、菜单
// 和小面板都要画进最上面那个对话框里，见 Raised.tsx。

import {
    createMemo,
    createRoot,
    createSignal,
    onCleanup,
    onMount,
} from "solid-js";
import { holdPlace } from "./place";

const [stack, setStack] = createSignal<readonly HTMLDialogElement[]>([]);
const top = createRoot(() => createMemo(() => stack().at(-1)));

/** 此刻点得到的那一层：最后打开的对话框，没有对话框时是整个页面 */
export const topLayer = (): HTMLElement => top() ?? document.body;

/** 须在组件内调用。first 给出打开后焦点放在哪里，不给就由浏览器定；关上后回到原处 */
export function holdModal(
    dialog: () => HTMLDialogElement,
    first?: () => HTMLElement | undefined,
): void {
    const goBack = holdPlace();
    onMount(() => {
        const el = dialog();
        // jsdom 没有 showModal
        if (typeof el.showModal === "function") el.showModal();
        else el.setAttribute("open", "");
        setStack((list) => [...list, el]);
        first?.()?.focus({ preventScroll: true });
    });
    onCleanup(() => {
        const el = dialog();
        setStack((list) => list.filter((item) => item !== el));
        if (el.open) el.close?.();
        goBack();
    });
}
