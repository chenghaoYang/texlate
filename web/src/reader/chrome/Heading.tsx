// 工具栏里的论文标题：只写一行，停一会儿看全题目、英文原题和出处，点开是译文信息。

import { createUniqueId, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import type { Entry } from "../../library/entries";
import { originalOf } from "../../library/entries";
import { play, QUICK } from "../../motion/spring";
import { createHoverCard, type HoverCard } from "../../ui/hover";
import { place } from "../../ui/Popover";
import About, { aboutLine } from "./About";
import { s } from "./strings";

function Card(props: {
    id: string;
    entry: Entry;
    name: string;
    anchor: Element;
    hover: HoverCard<never>;
    ref(el: HTMLElement): void;
}) {
    let root!: HTMLDivElement;
    onMount(() => {
        root.showPopover?.();
        const at = place(
            props.anchor.getBoundingClientRect(),
            { width: root.offsetWidth, height: root.offsetHeight },
            { width: innerWidth, height: innerHeight },
        );
        root.style.left = `${at.left}px`;
        root.style.top = `${at.top}px`;
        if (!props.hover.shown()?.byKey)
            play(
                root,
                [
                    { opacity: 0, transform: "scale(0.98)" },
                    { opacity: 1, transform: "none" },
                ],
                QUICK,
            );
    });
    return (
        <div
            ref={(el) => {
                root = el;
                props.ref(el);
            }}
            id={props.id}
            popover="manual"
            role="tooltip"
            class="ui-popover rd-heading-card"
            onPointerEnter={(e) => props.hover.enter(e)}
            onPointerLeave={() => props.hover.leave()}
        >
            <About entry={props.entry} name={props.name} />
        </div>
    );
}

export default function Heading(props: {
    name: string;
    entry?: Entry;
    onOpen(): void;
}) {
    const id = createUniqueId();
    let trigger!: HTMLButtonElement;
    let panel: HTMLElement | undefined;
    const card = createHoverCard<never>({
        trigger: () => trigger,
        panel: () => panel,
    });
    /** 栏里已经写全了，又没有别的可说，就不弹 */
    const worth = () =>
        !!props.entry &&
        (trigger.scrollWidth > trigger.clientWidth ||
            !!originalOf(props.entry) ||
            !!aboutLine(props.entry));
    const enter = (e: PointerEvent) => worth() && card.enter(e);
    const space = (e: KeyboardEvent, down: boolean) => {
        if (e.key !== " ") return;
        e.preventDefault();
        if (down && worth()) card.toggle();
    };
    onCleanup(card.close);
    return (
        <>
            <button
                ref={(el) => (trigger = el)}
                type="button"
                class="rd-heading"
                aria-describedby={card.shown() ? id : undefined}
                onPointerEnter={enter}
                onPointerMove={enter}
                onPointerLeave={card.leave}
                onBlur={() => card.shown()?.byKey && card.close()}
                onKeyDown={(e) => space(e, true)}
                onKeyUp={(e) => space(e, false)}
                onClick={() => {
                    card.close();
                    props.onOpen();
                }}
            >
                {props.name}
                <span class="sr-only">{s.about}</span>
            </button>
            <Show when={card.shown() && props.entry}>
                {(entry) => (
                    <Portal>
                        <Card
                            id={id}
                            ref={(el) => (panel = el)}
                            entry={entry()}
                            name={props.name}
                            anchor={trigger}
                            hover={card}
                        />
                    </Portal>
                )}
            </Show>
        </>
    );
}
