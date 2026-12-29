// Shelf —— 一行可横滑的内容：标题、说明、「查看全部」与左右翻页。
// 末端露出半个条目提示还有更多；翻页按钮只在指针靠近且确实能翻时出现。

import { createSignal, onCleanup, onMount, Show, type JSX } from "solid-js";
import Icon from "../components/Icon";
import { ui } from "./strings";

export interface ShelfProps {
    title: string;
    note?: string;
    /** 条目宽度，任意 CSS 长度 */
    item?: string;
    /** 每列叠放几个条目 */
    rows?: number;
    onAll?: () => void;
    class?: string;
    children: JSX.Element;
}

export default function Shelf(props: ShelfProps) {
    let track!: HTMLDivElement;
    const [ends, setEnds] = createSignal({ start: true, end: true });
    const measure = () => {
        const rest = track.scrollWidth - track.clientWidth - track.scrollLeft;
        setEnds({ start: track.scrollLeft < 4, end: rest < 4 });
    };
    onMount(() => {
        const watch = new ResizeObserver(measure);
        watch.observe(track);
        measure();
        onCleanup(() => watch.disconnect());
    });
    const page = (dir: 1 | -1) =>
        track.scrollBy({
            left: dir * track.clientWidth * 0.9,
            behavior: "smooth",
        });

    return (
        <section class={`ui-shelf ${props.class ?? ""}`}>
            <header class="ui-shelf-head">
                <div>
                    <h2>{props.title}</h2>
                    <Show when={props.note}>
                        <p>{props.note}</p>
                    </Show>
                </div>
                <Show when={props.onAll}>
                    <button
                        type="button"
                        class="ui-link"
                        onClick={() => props.onAll?.()}
                    >
                        {ui.all}
                    </button>
                </Show>
            </header>
            <div class="ui-shelf-body">
                <div
                    ref={(el) => (track = el)}
                    class="ui-shelf-track"
                    style={{
                        "--shelf-item": props.item ?? "280px",
                        "--shelf-rows": props.rows ?? 1,
                    }}
                    onScroll={measure}
                >
                    {props.children}
                </div>
                <button
                    type="button"
                    class="ui-shelf-page prev"
                    aria-label={ui.previous}
                    disabled={ends().start}
                    onClick={() => page(-1)}
                >
                    <Icon name="chevronLeft" size={20} />
                </button>
                <button
                    type="button"
                    class="ui-shelf-page next"
                    aria-label={ui.next}
                    disabled={ends().end}
                    onClick={() => page(1)}
                >
                    <Icon name="chevronRight" size={20} />
                </button>
            </div>
        </section>
    );
}
