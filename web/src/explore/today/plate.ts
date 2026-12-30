import { createSignal, onCleanup, onMount } from "solid-js";

export interface Plate {
    /** 文字块占卡片高度的比例，最前一层纸就留这么高 */
    share(): number;
    /** 卡片有多宽；量到之前为 0 */
    width(): number;
    /** 给文字块的 ref */
    words(el: HTMLElement): void;
}

/** 量文字块有多高、卡片有多宽 */
export function createPlate(): Plate {
    let words: HTMLElement | undefined;
    const [share, setShare] = createSignal(0.36);
    const [width, setWidth] = createSignal(0);
    onMount(() => {
        const card = words?.offsetParent;
        if (!words || !card) return;
        const measure = () => {
            if (!card.clientHeight) return;
            setWidth(card.clientWidth);
            setShare(words!.offsetHeight / card.clientHeight);
        };
        measure();
        const watch = new ResizeObserver(measure);
        watch.observe(words);
        watch.observe(card);
        onCleanup(() => watch.disconnect());
    });
    return { share, width, words: (el) => (words = el) };
}
