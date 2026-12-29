import { createSignal, onCleanup, onMount } from "solid-js";

/** 文字块有多高，最前一层纸就留多高。返回它占卡片高度的比例，与文字块的 ref */
export function createPlate(): [() => number, (el: HTMLElement) => void] {
    let words: HTMLElement | undefined;
    const [plate, setPlate] = createSignal(0.36);
    onMount(() => {
        const card = words?.offsetParent;
        if (!words || !card) return;
        const measure = () => {
            if (card.clientHeight)
                setPlate(words!.offsetHeight / card.clientHeight);
        };
        measure();
        const watch = new ResizeObserver(measure);
        watch.observe(words);
        watch.observe(card);
        onCleanup(() => watch.disconnect());
    });
    return [plate, (el) => (words = el)];
}
