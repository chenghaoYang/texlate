// 袋子的上半截：每个方向一张签，一眼看出哪几样看得多。末尾那张没染色的用来加新的方向。

import { createComputed, createEffect, For, on } from "solid-js";
import type { Art } from "../../api/client";
import PaperArt from "../../art/PaperArt";
import { play, SNAPPY } from "../../motion/spring";
import type { MenuEntry } from "../../ui/menu";
import Title from "../../ui/Title";
import type { Direction } from "./directions";
import { focusOn, ringing } from "./focus";
import { blank } from "./look";
import type { Seats } from "./seats";
import Slip from "./Slip";
import { s } from "./strings";

const BLANK: Art = { motif: "field", hue: 255, seed: 42 };

export default function Rack(props: {
    seats: Seats;
    selected: string | undefined;
    looks(direction: Direction): Art;
    /** 打开时一张张升起来；键盘打开的直接在原处 */
    rising: boolean;
    /** 正在加方向 */
    adding: boolean;
    menuOf(direction: Direction): MenuEntry[];
    onSelect(key: string): void;
    onRemove(direction: Direction): void;
    onRename(direction: Direction): void;
    onAdd(at: HTMLElement): void;
}) {
    let row!: HTMLDivElement;
    const stops = () => [
        ...row.querySelectorAll<HTMLElement>("[data-seat]:not([data-gone])"),
    ];

    const order = () => props.seats.list().map(({ key }) => key);
    // 元素在文档里一挪，焦点就丢了，挪好以后还给它
    let held: { on: HTMLElement; ring: boolean } | undefined;
    createComputed(
        on(order, () => {
            const on = document.activeElement;
            held =
                on instanceof HTMLElement && on.dataset.seat
                    ? { on, ring: ringing() }
                    : undefined;
        }),
    );
    // 有人挪到最前、有人让出位置时，其余的滑过去
    let places = new Map<string, number>();
    createEffect(
        on(order, () => {
            if (held && document.activeElement === document.body)
                focusOn(held.on, held.ring);
            const now = new Map<string, number>();
            for (const el of row.querySelectorAll<HTMLElement>("[data-seat]")) {
                const key = el.dataset.seat!;
                now.set(key, el.offsetLeft);
                const shift =
                    (places.get(key) ?? el.offsetLeft) - el.offsetLeft;
                if (shift)
                    play(
                        el,
                        [
                            { transform: `translateX(${shift}px)` },
                            { transform: "none" },
                        ],
                        SNAPPY,
                    );
            }
            places = now;
        }),
    );
    /** 打开那一刻就在的才一张接一张；后来加上的马上升起来 */
    let opened = false;
    createEffect(() => {
        if (props.seats.list().length) queueMicrotask(() => (opened = true));
    });

    const walk = (e: KeyboardEvent & { currentTarget: HTMLElement }) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const here = e.target as HTMLElement;
        const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
        const direction = props.seats
            .list()
            .find(({ key }) => key === here.dataset.seat);
        if (by) {
            const list = stops();
            list[list.indexOf(here) + by]?.focus();
        } else if (direction && e.key === "Backspace")
            props.onRemove(direction);
        else if (direction && e.key === "F2") props.onRename(direction);
        else return;
        e.preventDefault();
    };

    // 签多到一行放不下时，选中的总在眼前
    createEffect(
        on(
            () => props.selected,
            (key) =>
                stops()
                    .find((el) => el.dataset.seat === key)
                    ?.scrollIntoView?.({ block: "nearest", inline: "nearest" }),
        ),
    );
    /** 只有竖着的滚轮时也能横着走；走得动的时候，面板就不跟着往下拉 */
    const roll = (e: WheelEvent) => {
        if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
        const before = row.scrollLeft;
        row.scrollLeft += e.deltaY;
        if (row.scrollLeft !== before) e.stopPropagation();
    };

    return (
        <div class="pocket-rack">
            <div
                ref={(el) => (row = el)}
                class="pocket-row"
                role="group"
                aria-label={s.rack}
                onKeyDown={walk}
                onWheel={roll}
            >
                <For each={props.seats.list()}>
                    {(direction, i) => {
                        const turn = opened
                            ? 0
                            : props.rising
                              ? i()
                              : undefined;
                        return (
                            <Slip
                                direction={direction}
                                art={props.looks(direction)}
                                selected={direction.key === props.selected}
                                gone={props.seats.gone(direction)}
                                turn={turn}
                                menu={() => props.menuOf(direction)}
                                onSelect={() => props.onSelect(direction.key)}
                            />
                        );
                    }}
                </For>
                <button
                    type="button"
                    class="slip slip-blank"
                    data-seat=""
                    aria-haspopup="dialog"
                    aria-expanded={props.adding}
                    onClick={(e) => {
                        // 鼠标点按钮不带焦点；关掉小面板后要能回到这里
                        focusOn(e.currentTarget, false);
                        props.onAdd(e.currentTarget);
                    }}
                >
                    <span class="slip-sleeve">
                        <span class="slip-sheet">
                            <PaperArt art={BLANK} design={blank} tone="plain" />
                        </span>
                    </span>
                    <span class="slip-label">
                        <Title text={s.add} />
                    </span>
                </button>
            </div>
        </div>
    );
}
