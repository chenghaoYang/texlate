// 一行放不下的公式：先缩小，缩到底还放不下就横着滑。

import { onCleanup, onMount } from "solid-js";

/** 再小就看不清上下标了 */
const SMALLEST = 0.72;

/** 按公式的宽度写好 --fit，样式表拿它乘字号。返回重新量一次的办法，公式换了时用 */
export function fitFormula(el: () => HTMLElement): () => void {
    let width = 0;
    const measure = () => {
        const box = el();
        width = box.clientWidth;
        box.style.removeProperty("--fit");
        const over = width ? box.scrollWidth / width : 1;
        if (over > 1)
            box.style.setProperty(
                "--fit",
                // 少算百分之一，免得取整后还差一个像素
                `${Math.max(SMALLEST, 0.99 / over)}`,
            );
        // 要滑动时，用键盘也能停在上面
        if (over * SMALLEST > 1) box.tabIndex = 0;
        else box.removeAttribute("tabindex");
    };
    onMount(() => {
        measure();
        // 公式的字体第一次用到时才去取，取来后宽度会变
        void document.fonts?.ready.then(measure);
        if (typeof ResizeObserver === "undefined") return;
        const watch = new ResizeObserver(() => {
            if (el().clientWidth !== width) measure();
        });
        watch.observe(el());
        onCleanup(() => watch.disconnect());
    });
    return measure;
}
