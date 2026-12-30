// 侧面的小目录：宽处是一列字，窄处收成右缘几道短线，停上去才展开成字。

import {
    createEffect,
    createSignal,
    Index,
    onCleanup,
    onMount,
    Show,
} from "solid-js";
import { calmMotion } from "../motion/spring";
import { s } from "./strings";

export interface Stop {
    /** 对应小节的 data-part */
    part: string;
    label: string;
    /** 正在写，还没有内容 */
    pending?: boolean;
}

/** 少于这么多节时一眼看得完，不放目录 */
const ENOUGH = 3;
/** 小节滚到离顶端这么近就算正在读 */
const LINE = 96;

export default function Outline(props: { stops: Stop[] }) {
    let nav!: HTMLElement;
    const [here, setHere] = createSignal("");
    // 点过之后以点的为准，直到自己动手滚动
    let picked = false;

    const page = () => nav.closest<HTMLElement>(".insight");
    const scroller = () =>
        nav.closest<HTMLElement>(
            ".ui-sheet-scroll, .insight-scroll, .insight-view",
        );
    const partOf = (name: string) =>
        page()?.querySelector<HTMLElement>(`[data-part="${name}"]`);

    const locate = () => {
        const view = scroller();
        if (!view || picked) return;
        const frame = view.getBoundingClientRect();
        // 大面板展开的途中整个是缩小的，量到的距离要还原
        const scale = frame.height / view.offsetHeight || 1;
        const range = view.scrollHeight - view.clientHeight;
        const reach = view.clientHeight - LINE;
        // 最后一屏里判断线跟着往下走，末尾几节才轮得到
        const tail = Math.min(range, reach);
        const done =
            tail > 0 ? Math.max(0, 1 - (range - view.scrollTop) / tail) : 0;
        const line = frame.top + (LINE + reach * done) * scale;
        const passed = props.stops.filter((stop) => {
            const part = partOf(stop.part);
            return part && part.getBoundingClientRect().top <= line;
        });
        setHere((passed.at(-1) ?? props.stops[0])?.part ?? "");
    };

    onMount(() => {
        const view = scroller();
        if (!view) return;
        const free = () => (picked = false);
        view.addEventListener("scroll", locate, { passive: true });
        for (const type of ["wheel", "pointerdown", "keydown"])
            view.addEventListener(type, free, { capture: true, passive: true });
        onCleanup(() => {
            view.removeEventListener("scroll", locate);
            for (const type of ["wheel", "pointerdown", "keydown"])
                view.removeEventListener(type, free, { capture: true });
        });
    });
    createEffect(() => {
        void props.stops.length;
        locate();
    });

    const go = (name: string, byKeyboard: boolean) => {
        const part = partOf(name);
        if (!part) return;
        picked = true;
        setHere(name);
        part.scrollIntoView({
            block: "start",
            behavior: byKeyboard || calmMotion() ? "auto" : "smooth",
        });
        part.focus({ preventScroll: true });
    };

    return (
        <nav
            ref={(el) => (nav = el)}
            class="insight-outline"
            aria-label={s.outline}
        >
            <Show when={props.stops.length >= ENOUGH}>
                <ol>
                    <Index each={props.stops}>
                        {(stop) => (
                            <li>
                                <button
                                    type="button"
                                    aria-current={
                                        here() === stop().part || undefined
                                    }
                                    disabled={stop().pending}
                                    onClick={(e) =>
                                        go(stop().part, e.detail === 0)
                                    }
                                >
                                    <span>{stop().label}</span>
                                </button>
                            </li>
                        )}
                    </Index>
                </ol>
            </Show>
        </nav>
    );
}
