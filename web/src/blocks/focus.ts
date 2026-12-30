// 图上「正在看哪一点」：指到时临时显示，点一下留住，键盘走到哪里就留在哪里。

import { createSignal, onCleanup, onMount, type Accessor } from "solid-js";
import { calmMotion } from "../motion/spring";
import { walk } from "./plot";

/** 按下这个键该走到第几项；与图无关的按键返回空 */
export type Step = (key: string, at: number) => number | undefined;
/** 一共 count 项，按给出的顺序走；columns 是一行几格 */
export const stepping =
    (count: number, columns?: number): Step =>
    (key, at) =>
        walk(key, at, count, columns);

export interface Focus {
    /** 正在看的序号，没有时为 -1 */
    at: Accessor<number>;
    hover(index: number): void;
    pin(index: number): void;
    clear(): void;
    /** 方向键走到下一项，Esc 放开；带修饰键的留给别处 */
    key(e: KeyboardEvent, step: Step): void;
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
        key(e, step) {
            if (e.metaKey || e.ctrlKey || e.altKey) return;
            if (e.key === "Escape" && at() >= 0) {
                clear();
                e.stopPropagation();
                return;
            }
            const next = step(e.key, at());
            if (next === undefined) return;
            e.preventDefault();
            hover(-1);
            setPinned(next);
        },
    };
}

/** 元素的一条边，随容器变化；挂载时先量一次，首帧就是对的 */
function createSide(
    el: () => HTMLElement,
    side: "clientWidth" | "clientHeight",
    initial: number,
): Accessor<number> {
    const [size, setSize] = createSignal(initial);
    onMount(() => {
        const read = () => {
            const next = el()[side];
            if (next) setSize(next);
        };
        read();
        if (typeof ResizeObserver === "undefined") return;
        const watch = new ResizeObserver(read);
        watch.observe(el());
        onCleanup(() => watch.disconnect());
    });
    return size;
}
export const createWidth = (el: () => HTMLElement, initial = 640) =>
    createSide(el, "clientWidth", initial);
export const createHeight = (el: () => HTMLElement) =>
    createSide(el, "clientHeight", 0);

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
        const watch = new IntersectionObserver((entries) => {
            // 滚得快时，进来又出去会攒在一次里报；只看头一条可能就一直藏着
            if (!entries.some(({ isIntersecting }) => isIntersecting)) return;
            watch.disconnect();
            start();
        });
        watch.observe(el());
        onCleanup(() => watch.disconnect());
    });
    return phase;
}
