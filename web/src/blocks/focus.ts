// 图上「正在看哪一点」：指到时临时显示，点一下留住，键盘走到哪里就留在哪里。

import { createSignal, onCleanup, onMount, type Accessor } from "solid-js";
import { calmMotion } from "../motion/spring";
import { walk } from "./plot";

export interface Focus {
    /** 正在看的序号，没有时为 -1 */
    at: Accessor<number>;
    hover(index: number): void;
    pin(index: number): void;
    clear(): void;
    /** 处理方向键、Home、End 与 Esc；用掉这次按键时返回真 */
    key(e: KeyboardEvent, count: number, columns?: number): boolean;
}

export function createFocus(): Focus {
    const [hovered, hover] = createSignal(-1);
    const [pinned, setPinned] = createSignal(-1);
    const at = () => (hovered() >= 0 ? hovered() : pinned());
    const clear = () => {
        hover(-1);
        setPinned(-1);
    };
    return {
        at,
        hover,
        clear,
        pin: (index) => setPinned((was) => (was === index ? -1 : index)),
        key(e, count, columns) {
            if (e.metaKey || e.ctrlKey || e.altKey) return false;
            if (e.key === "Escape" && at() >= 0) {
                clear();
                e.stopPropagation();
                return true;
            }
            const next = walk(e.key, at(), count, columns);
            if (next === undefined) return false;
            e.preventDefault();
            hover(-1);
            setPinned(next);
            return true;
        },
    };
}

/** 元素宽度，随容器变化；挂载时先量一次，首帧就是对的 */
export function createWidth(
    el: () => HTMLElement,
    initial = 640,
): Accessor<number> {
    const [width, setWidth] = createSignal(initial);
    onMount(() => {
        const read = () => {
            const next = el().clientWidth;
            if (next) setWidth(next);
        };
        read();
        if (typeof ResizeObserver === "undefined") return;
        const watch = new ResizeObserver(read);
        watch.observe(el());
        onCleanup(() => watch.disconnect());
    });
    return width;
}

/**
 * 图形第一次进入视野时长出来，只此一次。返回 "wait"、"enter" 或空：
 * 样式表据此先藏起图形再播放。看不到的环境一律直接显示。
 */
export function createEntrance(el: () => Element): Accessor<string> {
    const [phase, setPhase] = createSignal("");
    onMount(() => {
        if (calmMotion() || typeof IntersectionObserver === "undefined") return;
        const start = () => {
            setPhase("enter");
            setTimeout(() => setPhase(""), 500);
        };
        setPhase("wait");
        const watch = new IntersectionObserver(
            ([entry]) => {
                if (!entry.isIntersecting) return;
                watch.disconnect();
                start();
            },
            { rootMargin: "0px 0px -8% 0px" },
        );
        watch.observe(el());
        onCleanup(() => watch.disconnect());
    });
    return phase;
}
