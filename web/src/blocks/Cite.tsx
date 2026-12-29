// 出处标签：安静地跟在数字或句子后面。停一会儿看原文那句，点一下打开那一页。

import { createResource, createSignal, onCleanup, Show } from "solid-js";
import { Portal } from "solid-js/web";
import type { Cite } from "../api/client";
import { play, QUICK } from "../motion/spring";
import { place } from "../ui/Popover";
import {
    citeLabel,
    openCite,
    paperOf,
    sameTarget,
    shortName,
    useBlocks,
} from "./context";
import { passage } from "./passage";
import { s } from "./strings";

const OPEN_MS = 400;
const CLOSE_MS = 200;

let ids = 0;

/** 悬停卡片：原文那一句放在上下文里，下面是译文 */
function Card(props: {
    cite: Cite;
    id: string;
    anchor: Element;
    onEnter(): void;
    onLeave(): void;
}) {
    const blocks = useBlocks();
    const paper = () => paperOf(blocks(), props.cite.paper);
    const [around] = createResource(
        () => paper()?.task_id,
        (taskId) => passage(taskId, props.cite.quote).catch(() => undefined),
    );
    const settle = (el: HTMLElement) => {
        const at = place(
            props.anchor.getBoundingClientRect(),
            { width: el.offsetWidth, height: el.offsetHeight },
            { width: innerWidth, height: innerHeight },
            "top",
        );
        el.style.left = `${at.left}px`;
        el.style.top = `${at.top}px`;
        el.dataset.side = at.side;
    };
    const mount = (el: HTMLElement) => {
        queueMicrotask(() => {
            if (!el.isConnected) return;
            el.showPopover?.();
            settle(el);
            play(
                el,
                [
                    { opacity: 0, transform: "scale(0.97)" },
                    { opacity: 1, transform: "none" },
                ],
                QUICK,
            );
        });
        if (typeof ResizeObserver === "undefined") return;
        const watch = new ResizeObserver(() => settle(el));
        watch.observe(el);
        onCleanup(() => watch.disconnect());
    };
    return (
        <Portal>
            <div
                ref={mount}
                id={props.id}
                popover="manual"
                role="tooltip"
                class="ui-popover bk-cite-card"
                onPointerEnter={() => props.onEnter()}
                onPointerLeave={() => props.onLeave()}
            >
                <Show when={paper()}>
                    {(card) => <p class="bk-cite-paper">{shortName(card())}</p>}
                </Show>
                <blockquote>
                    <Show
                        when={around.latest}
                        fallback={<mark>{props.cite.quote}</mark>}
                    >
                        {(found) => (
                            <>
                                {found().before} <mark>{found().quote}</mark>
                                {found().after}
                            </>
                        )}
                    </Show>
                </blockquote>
                <Show when={around.latest?.translation}>
                    <p class="bk-cite-zh">{around.latest?.translation}</p>
                </Show>
                <Show when={props.cite.page}>
                    {(page) => (
                        <p class="bk-cite-foot">
                            {props.cite.numbers
                                ? s.foundNumbers(page())
                                : s.found(page())}
                        </p>
                    )}
                </Show>
            </div>
        </Portal>
    );
}

export default function CiteChip(props: { cite: Cite }) {
    const blocks = useBlocks();
    const id = `bk-cite-${++ids}`;
    const [open, setOpen] = createSignal(false);
    let chip!: HTMLButtonElement;
    let timer = 0;
    const later = (next: boolean, wait: number) => {
        clearTimeout(timer);
        timer = window.setTimeout(() => setOpen(next), wait);
    };
    const enter = () => later(true, open() ? 0 : OPEN_MS);
    const leave = () => later(false, CLOSE_MS);
    const shut = () => {
        clearTimeout(timer);
        setOpen(false);
    };
    onCleanup(shut);
    return (
        <Show when={props.cite.found}>
            {/* 用空格而不用外边距：标签折到下一行时，行首不会多出一截 */}{" "}
            <button
                ref={(el) => (chip = el)}
                type="button"
                class="bk-cite"
                aria-current={
                    sameTarget(props.cite, blocks().active) || undefined
                }
                aria-describedby={open() ? id : undefined}
                aria-label={
                    props.cite.page ? s.openPage(props.cite.page) : s.openPaper
                }
                onPointerEnter={enter}
                onPointerLeave={leave}
                onFocus={(e) =>
                    e.currentTarget.matches(":focus-visible") && enter()
                }
                onBlur={leave}
                onKeyDown={(e) => {
                    if (e.key !== "Escape" || !open()) return;
                    e.stopPropagation();
                    shut();
                }}
                onClick={(e) => {
                    e.stopPropagation();
                    shut();
                    openCite(blocks(), props.cite);
                }}
            >
                {citeLabel(blocks(), props.cite)}
                <Show when={open()}>
                    <Card
                        cite={props.cite}
                        id={id}
                        anchor={chip}
                        onEnter={enter}
                        onLeave={leave}
                    />
                </Show>
            </button>
        </Show>
    );
}

/** 一组数字的出处怎样摆：全指向同一页时合成一处，否则各自跟在数字后面 */
export interface Sourcing {
    common?: Cite;
    /** 有的数字对上了原文，因此没对上的要标出来 */
    some: boolean;
}

export function sourcing(
    cites: readonly (Cite | null | undefined)[],
): Sourcing {
    const found = cites.filter((cite): cite is Cite => !!cite?.found);
    const [first] = found;
    const together =
        found.length > 1 &&
        found.length === cites.length &&
        found.every(
            (cite) => cite.paper === first.paper && cite.page === first.page,
        );
    return { common: together ? first : undefined, some: found.length > 0 };
}

/** 这个数字要不要标成没对上原文 */
export const doubtful = (
    cite: Cite | null | undefined,
    group: Sourcing,
): boolean => (cite ? !cite.found : group.some);
