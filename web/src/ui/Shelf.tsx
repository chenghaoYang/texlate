// Shelf —— 一行可横滑的内容：标题、说明、「查看全部」与左右翻页。
// 末端露出半个条目提示还有更多；翻页按钮只在指针靠近且确实能翻时出现。

import {
    createEffect,
    createMemo,
    createSignal,
    on,
    onCleanup,
    onMount,
    Show,
    type JSX,
} from "solid-js";
import Icon from "../components/Icon";
import { calmMotion } from "../motion/spring";
import { fitShelf, type ShelfFit } from "./shelfFit";
import { ui } from "./strings";

export interface ShelfProps {
    title: string;
    note?: string;
    /** 条目宽度，任意 CSS 长度 */
    item?: string;
    /** 每列叠放几个条目；给了 fit 时是最多几个 */
    rows?: number;
    /** 按条目数自动定行列，放得下就铺满一行宽。给了它就不看 item */
    fit?: ShelfFit;
    onAll?: () => void;
    class?: string;
    children: JSX.Element;
}

export default function Shelf(props: ShelfProps) {
    let track!: HTMLDivElement;
    const [ends, setEnds] = createSignal({ start: true, end: true });
    const [room, setRoom] = createSignal({ width: 0, gap: 0 });
    const reach = () => {
        const rest = track.scrollWidth - track.clientWidth - track.scrollLeft;
        setEnds({ start: track.scrollLeft < 4, end: rest < 4 });
    };
    const measure = () => {
        const { paddingLeft, paddingRight, columnGap } =
            getComputedStyle(track);
        setRoom({
            width:
                track.clientWidth -
                parseFloat(paddingLeft) -
                parseFloat(paddingRight),
            gap: parseFloat(columnGap),
        });
        reach();
    };
    const grid = createMemo(() => {
        const { fit, rows = 1, item = "280px" } = props;
        const { width, gap } = room();
        if (!fit) return { rows, item };
        const { rows: deep, columns } = fitShelf(fit, width, rows, gap);
        const even = `(100% - ${(columns - 1) * gap}px) / ${columns}`;
        return {
            rows: deep,
            item: fit.most ? `min(${fit.most}px, ${even})` : `calc(${even})`,
        };
    });
    onMount(() => {
        const watch = new ResizeObserver(measure);
        watch.observe(track);
        measure();
        // 行列一变，还能不能往后翻也跟着变
        createEffect(on(grid, reach));
        onCleanup(() => watch.disconnect());
    });
    const page = (dir: 1 | -1) =>
        track.scrollBy({
            left: dir * track.clientWidth * 0.9,
            behavior: calmMotion() ? "auto" : "smooth",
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
                    data-rows={grid().rows}
                    style={{
                        "--shelf-item": grid().item,
                        "--shelf-rows": grid().rows,
                    }}
                    onScroll={reach}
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
