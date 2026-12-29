// 常驻在底部的一条：提问框、多选操作条。提示条也出现在底部，按它们的高度往上让。

import { onCleanup, onMount } from "solid-js";

/** 提示条与这一条之间的空隙 */
const GAP = 12;

const bars = new Set<HTMLElement>();

/** 按排版位置量：面板和操作条出现时还在移动，画面上的位置不准 */
function roomFor(bar: HTMLElement): number {
    const sheet = bar.closest("dialog");
    const below = sheet
        ? innerHeight - sheet.offsetTop - sheet.offsetHeight
        : 0;
    return below + bar.offsetHeight + GAP;
}

function place(): void {
    const { style } = document.documentElement;
    if (bars.size)
        style.setProperty(
            "--bottom-bar",
            `${Math.max(...[...bars].map(roomFor))}px`,
        );
    else style.removeProperty("--bottom-bar");
}

/** 让提示条停在这一条上面，它长高时跟着；须在组件内调用 */
export function liftToasts(bar: () => HTMLElement): void {
    onMount(() => {
        const el = bar();
        const watch = new ResizeObserver(place);
        bars.add(el);
        watch.observe(el);
        place();
        onCleanup(() => {
            watch.disconnect();
            bars.delete(el);
            place();
        });
    });
}
