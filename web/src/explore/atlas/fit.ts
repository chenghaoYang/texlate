// 画布有多少像素，由元素的大小和屏幕的像素密度定，两样都会变。

import { createSignal, onCleanup, onMount } from "solid-js";
import { pixelRatio } from "../../ui/pixelRatio";

/** 元素此刻的大小与像素密度；画的时候读一下，一变就会重画。须在组件内调用 */
export function createFit(el: () => Element): () => string {
    const [size, setSize] = createSignal("");
    onMount(() => {
        const host = el();
        const read = () => setSize(`${host.clientWidth} ${host.clientHeight}`);
        read();
        const watch = new ResizeObserver(read);
        watch.observe(host);
        onCleanup(() => watch.disconnect());
    });
    return () => `${size()} ${pixelRatio()}`;
}
