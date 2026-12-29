// 出处标签：安静地跟在数字或句子后面。停一会儿看原文那句，点一下打开那一页。

import {
    createResource,
    createSignal,
    For,
    onCleanup,
    onMount,
    Show,
} from "solid-js";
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
import { langOf } from "./prose";
import { s } from "./strings";

const OPEN_MS = 400;
const CLOSE_MS = 200;
/** 刚看完一张卡片，移到下一个标签时不必再等 */
const SKIP_MS = 300;
/** 一张卡片最多列几句引文 */
const QUOTES = 3;

let ids = 0;
let lastShut = 0;

interface Source {
    /** 都在同一页的引文，一个或几个 */
    cites: readonly Cite[];
    /** 出处管的是整块的数据，不是某一句话 */
    whole?: boolean;
}

/** 一句引文。只有一句时放回上下文里，并附上译文 */
function Excerpt(props: { cite: Cite; alone: boolean }) {
    const blocks = useBlocks();
    const [around] = createResource(
        () => {
            const task = paperOf(blocks(), props.cite.paper)?.task_id;
            return props.alone && task
                ? ([task, props.cite.quote] as const)
                : undefined;
        },
        ([task, quote]) => passage(task, quote).catch(() => undefined),
    );
    return (
        <>
            <blockquote lang={langOf(props.cite.quote)}>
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
        </>
    );
}

function Card(
    props: Source & {
        id: string;
        anchor: Element;
        onEnter(): void;
        onLeave(): void;
        onScroll(): void;
    },
) {
    let root!: HTMLDivElement;
    const blocks = useBlocks();
    const first = () => props.cites[0];
    const rest = () => props.cites.length - QUOTES;
    const settle = () => {
        const at = place(
            props.anchor.getBoundingClientRect(),
            { width: root.offsetWidth, height: root.offsetHeight },
            { width: innerWidth, height: innerHeight },
            "top",
        );
        root.style.left = `${at.left}px`;
        root.style.top = `${at.top}px`;
        root.dataset.side = at.side;
    };
    onMount(() => {
        root.showPopover?.();
        settle();
        play(
            root,
            [
                { opacity: 0, transform: "scale(0.97)" },
                { opacity: 1, transform: "none" },
            ],
            QUICK,
        );
        // 页面一滚，标签就不在原处了
        const scrolled = (e: Event) =>
            root.contains(e.target as Node) || props.onScroll();
        window.addEventListener("scroll", scrolled, true);
        onCleanup(() => window.removeEventListener("scroll", scrolled, true));
        if (typeof ResizeObserver === "undefined") return;
        const watch = new ResizeObserver(settle);
        watch.observe(root);
        onCleanup(() => watch.disconnect());
    });
    return (
        <div
            ref={(el) => (root = el)}
            id={props.id}
            popover="manual"
            role="tooltip"
            class="ui-popover bk-cite-card"
            onPointerEnter={() => props.onEnter()}
            onPointerLeave={() => props.onLeave()}
        >
            <Show when={paperOf(blocks(), first().paper)}>
                {(paper) => <p class="bk-cite-paper">{shortName(paper())}</p>}
            </Show>
            <For each={props.cites.slice(0, QUOTES)}>
                {(cite) => (
                    <Excerpt cite={cite} alone={props.cites.length === 1} />
                )}
            </For>
            <Show when={first().page}>
                {(page) => (
                    <p class="bk-cite-foot">
                        {props.whole
                            ? s.dataFrom(page())
                            : props.cites.every((cite) => cite.numbers)
                              ? s.foundNumbers(page())
                              : s.found(page())}
                        {rest() > 0 ? ` · ${s.moreQuotes(rest())}` : ""}
                    </p>
                )}
            </Show>
        </div>
    );
}

export default function CiteChip(props: {
    cite: Cite | readonly Cite[];
    whole?: boolean;
}) {
    const blocks = useBlocks();
    const id = `bk-cite-${++ids}`;
    const cites = () => [props.cite].flat().filter((cite) => cite.found);
    const [open, setOpen] = createSignal(false);
    let chip!: HTMLButtonElement;
    let timer = 0;
    const show = (next: boolean) => {
        clearTimeout(timer);
        if (!next && open()) lastShut = performance.now();
        setOpen(next);
    };
    const later = (next: boolean, wait: number) => {
        clearTimeout(timer);
        timer = window.setTimeout(() => show(next), wait);
    };
    const enter = () =>
        later(
            true,
            open() || performance.now() - lastShut < SKIP_MS ? 0 : OPEN_MS,
        );
    const leave = () => later(false, CLOSE_MS);
    onCleanup(() => clearTimeout(timer));
    return (
        <Show when={cites()[0]}>
            {(first) => (
                <>
                    {/* 用空格而不用外边距：标签折到下一行时，行首不会多出一截 */}{" "}
                    <button
                        ref={(el) => (chip = el)}
                        type="button"
                        class="bk-cite"
                        aria-current={
                            cites().some((cite) =>
                                sameTarget(cite, blocks().active),
                            ) || undefined
                        }
                        aria-describedby={open() ? id : undefined}
                        aria-label={
                            first().page
                                ? s.openPage(first().page!)
                                : s.openPaper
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
                            show(false);
                        }}
                        onClick={(e) => {
                            e.stopPropagation();
                            show(false);
                            openCite(blocks(), first());
                        }}
                    >
                        {citeLabel(blocks(), first())}
                    </button>
                    <Show when={open()}>
                        <Portal>
                            <Card
                                cites={cites()}
                                whole={props.whole}
                                id={id}
                                anchor={chip}
                                onEnter={enter}
                                onLeave={leave}
                                onScroll={() => show(false)}
                            />
                        </Portal>
                    </Show>
                </>
            )}
        </Show>
    );
}

const samePage = (a: Cite, b: Cite) => a.paper === b.paper && a.page === b.page;

/** 相邻而又同页的出处并成一处，免得连着写几个一样的页码 */
export const merged = (cites: readonly Cite[]): Cite[][] => {
    const out: Cite[][] = [];
    for (const cite of cites) {
        const last = out.at(-1);
        if (last && samePage(last[0], cite)) last.push(cite);
        else out.push([cite]);
    }
    return out;
};

/** 一组数字的出处怎样摆：全指向同一页时合成一处，否则各自跟在数字后面 */
export interface Sourcing {
    common?: Cite[];
    /** 有的数字对上了原文，因此没对上的要标出来 */
    some: boolean;
}

export function sourcing(
    cites: readonly (Cite | null | undefined)[],
): Sourcing {
    const found = cites.filter((cite): cite is Cite => !!cite?.found);
    const together =
        found.length > 1 &&
        found.length === cites.length &&
        merged(found).length === 1;
    return { common: together ? found : undefined, some: found.length > 0 };
}

/** 这个数字要不要标成没对上原文 */
export const doubtful = (
    cite: Cite | null | undefined,
    group: Sourcing,
): boolean => (cite ? !cite.found : group.some);
