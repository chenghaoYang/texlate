// 回答往下长时跟不跟：人自己滚到了末尾才跟，往上一滚就停，并给一个回到最新的按钮。
// 新内容只接在下面，眼前的字不动。

import { createEffect, createSignal, on, onCleanup, onMount } from "solid-js";
import { calmMotion } from "../../motion/spring";

/** 离末尾这么近就算在末尾 */
const NEAR = 60;
/** 动手之后这么久之内的滚动算人滚的，其余是页面自己滚的 */
const HAND_MS = 400;
const HAND = ["wheel", "pointerdown", "keydown", "touchmove"];
const PAGING = /^(?:Page(?:Up|Down)|Home|End|Arrow(?:Up|Down)| )$/;

/** 是不是在动手滚动。点一条追问、敲回车发问，随后页面自己会滚，都不算 */
function scrolling(e: Event): boolean {
    if (e instanceof KeyboardEvent)
        return (
            PAGING.test(e.key) &&
            !(
                e.target instanceof Element &&
                e.target.closest("textarea, input")
            )
        );
    // 按在这一页自己身上的，是在拖滚动条
    return e.type !== "pointerdown" || e.target === e.currentTarget;
}

export interface Follow {
    /** 末尾在视野下方 */
    below(): boolean;
    /** 滚到末尾，并从此跟着 */
    latest(): void;
}

/** 须在组件内调用 */
export function createFollow(spec: {
    scroller(): HTMLElement;
    column(): HTMLElement;
    /** 内容的末尾，它后面只剩留白 */
    end(): Element;
    /** 吸在底部的输入框，内容从它下面滑过 */
    dock(): Element;
    live(): boolean;
}): Follow {
    const [below, setBelow] = createSignal(false);
    let following = false;
    let hand = -Infinity;
    let last = 0;

    /** 刚发问时整列正往上升，带着一段位移；位置都按停下来以后的算 */
    const drift = () =>
        parseFloat(getComputedStyle(spec.column()).transform.split(",")[5]!) ||
        0;
    const gap = () =>
        spec.end().getBoundingClientRect().bottom -
        drift() -
        spec.dock().getBoundingClientRect().top;
    const measure = () => setBelow(gap() > NEAR);

    /** 新的一块比窗口还高时，停在它的开头 */
    const toEnd = () => {
        const view = spec.scroller().getBoundingClientRect();
        const block = [...spec.column().querySelectorAll(".block")].at(-1);
        const top = block
            ? block.getBoundingClientRect().top -
              drift() -
              view.top -
              NEAR * 1.5
            : Infinity;
        const by = Math.min(gap() + NEAR / 2, Math.max(top, 0));
        if (by > 0)
            spec.scroller().scrollBy({
                top: by,
                behavior: calmMotion() ? "auto" : "smooth",
            });
    };

    // 新的一问从头读起，上一问跟到了末尾也不算
    createEffect(on(spec.live, () => (following = false)));
    onMount(() => {
        const scroller = spec.scroller();
        const touched = (e: Event) => {
            if (scrolling(e)) hand = performance.now();
        };
        const scrolled = () => {
            const now = scroller.scrollTop;
            const up = now < last;
            last = now;
            measure();
            if (performance.now() - hand < HAND_MS) following = !up && !below();
        };
        const grown = () => {
            if (following && spec.live()) toEnd();
            measure();
        };
        for (const sign of HAND)
            scroller.addEventListener(sign, touched, { passive: true });
        scroller.addEventListener("scroll", scrolled, { passive: true });
        const watch =
            typeof ResizeObserver === "undefined"
                ? undefined
                : new ResizeObserver(grown);
        watch?.observe(spec.column());
        onCleanup(() => {
            for (const sign of HAND)
                scroller.removeEventListener(sign, touched);
            scroller.removeEventListener("scroll", scrolled);
            watch?.disconnect();
        });
    });

    return {
        below,
        latest: () => {
            following = true;
            toEnd();
        },
    };
}
