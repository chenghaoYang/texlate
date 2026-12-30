// 出处的卡片：原文里的那一句、它在原表的哪一格，或原文的截图，以及核对到了哪一步。

import { For, Match, onCleanup, onMount, Show, Switch } from "solid-js";
import { titleOf } from "../explore/papers";
import { currentLang } from "../i18n";
import { play, QUICK } from "../motion/spring";
import { place } from "../ui/Popover";
import Title from "../ui/Title";
import { numeral, standing, writtenIn, type Backed } from "./backing";
import { elsewhere, useBlocks } from "./context";
import type { Evidence } from "./evidence";
import { langOf } from "./prose";
import SourceTable from "./SourceTable";
import { s } from "./strings";

/** 一张卡片最多列几句引文 */
const QUOTES = 3;
/** 旁边至少有这么高才摆在那里；更高的表在卡片里滚动 */
const ROOM = 180;

/** 挨着谁、摆在它的哪一边 */
export interface Spot {
    by: Element;
    side: "top" | "bottom";
}

/** 卡片里的内容：替哪几个数作证，和拿给人看的证据 */
export interface Look {
    backed: Backed;
    evidence?: Evidence;
}

/** 在引文里认出这几个数；T5 里的 5 不是 */
function finder(numbers: readonly string[]): RegExp | undefined {
    const wanted = [...new Set(numbers.filter(Boolean))].sort(
        (a, b) => b.length - a.length,
    );
    return wanted.length
        ? new RegExp(`(?<![A-Za-z])(${wanted.map(numeral).join("|")})`)
        : undefined;
}

/** 一句引文，说到的那几个数标出来：表格里的一行全是数，不标就得自己找 */
function Quote(props: { text: string; backed: Backed }) {
    const parts = () => {
        const found = finder(writtenIn(props.backed));
        return found ? props.text.split(found) : [props.text];
    };
    return (
        <mark>
            <For each={parts()}>
                {(text, i) => (
                    <Show when={i() % 2} fallback={text}>
                        <b>{text}</b>
                    </Show>
                )}
            </For>
        </mark>
    );
}

function Quotes(props: Look) {
    const image = () =>
        props.evidence && "image" in props.evidence && props.evidence.image;
    const passage = () =>
        props.evidence && "passage" in props.evidence && props.evidence.passage;
    const origin = () =>
        props.evidence && "origin" in props.evidence && props.evidence.origin;
    return (
        <Switch
            fallback={
                <For
                    each={props.backed.cites
                        .filter((cite) => cite.quote)
                        .slice(0, QUOTES)}
                >
                    {(cite) => (
                        <blockquote lang={langOf(cite.quote)}>
                            <Quote text={cite.quote} backed={props.backed} />
                        </blockquote>
                    )}
                </For>
            }
        >
            <Match when={origin()}>
                {(found) => (
                    <SourceTable origin={found()} backed={props.backed} />
                )}
            </Match>
            <Match when={image()}>
                {(url) => (
                    <img
                        class="paper-figure"
                        src={url()}
                        alt={props.backed.cites[0].quote}
                    />
                )}
            </Match>
            <Match when={passage()}>
                {(found) => (
                    <>
                        <blockquote lang={langOf(found().quote)}>
                            {found().before}
                            <Quote text={found().quote} backed={props.backed} />
                            {found().after}
                        </blockquote>
                        <Show when={found().translation}>
                            <p class="bk-cite-zh">{found().translation}</p>
                        </Show>
                    </>
                )}
            </Match>
        </Switch>
    );
}

export default function CiteCard(
    props: Look & {
        id: string;
        /** 从头试起，放得下就摆在那里 */
        spots: readonly Spot[];
        /** 用键盘打开的不做动画 */
        still: boolean;
        /** 打开后焦点停在按钮上 */
        grabs: boolean;
        ref(el: HTMLDivElement): void;
        onEnter(e: PointerEvent): void;
        onLeave(): void;
        /** 去原文 */
        onGo(): void;
        /** 收起，回到弹出它的地方 */
        onBack(): void;
    },
) {
    let root!: HTMLDivElement;
    let go: HTMLButtonElement | undefined;
    const blocks = useBlocks();
    const cites = () => props.backed.cites;
    /** 点了才去原文；没有时点标签就过去 */
    const action = () => (cites()[0].found ? blocks().citeAction : undefined);
    const table = () =>
        props.evidence && "origin" in props.evidence
            ? props.evidence.origin.table
            : undefined;
    const foot = () => {
        const rest = table() ? 0 : cites().length - QUOTES;
        return [standing(props.backed, table()), rest > 0 && s.moreQuotes(rest)]
            .filter(Boolean)
            .join(" · ");
    };
    /** 表在卡片里滚动时，露在外面的只是一部分 */
    const hidden = () => {
        const frame = root.querySelector(".bk-origin");
        return frame ? frame.scrollHeight - frame.clientHeight : 0;
    };
    const settle = () => {
        const size = {
            width: root.offsetWidth,
            height: root.offsetHeight + hidden(),
        };
        const view = { width: innerWidth, height: innerHeight };
        const tried = props.spots.map(({ by, side }) =>
            place(by.getBoundingClientRect(), size, view, side),
        );
        const at =
            tried.find(({ room }) => room >= Math.min(size.height, ROOM)) ??
            tried[tried.length - 1];
        root.style.left = `${at.left}px`;
        root.style.top = `${at.top}px`;
        root.style.setProperty("--room", `${at.room}px`);
        root.dataset.side = at.side;
    };
    onMount(() => {
        root.showPopover?.();
        settle();
        if (props.grabs) go?.focus();
        if (!props.still)
            play(
                root,
                [
                    { opacity: 0, transform: "scale(0.97)" },
                    { opacity: 1, transform: "none" },
                ],
                QUICK,
            );
        if (typeof ResizeObserver === "undefined") return;
        const watch = new ResizeObserver(settle);
        watch.observe(root);
        onCleanup(() => watch.disconnect());
    });
    return (
        <div
            ref={(el) => {
                root = el;
                props.ref(el);
            }}
            id={props.id}
            popover="manual"
            role={action() ? "dialog" : "tooltip"}
            aria-label={action() && foot()}
            class="ui-popover bk-cite-card"
            onPointerEnter={(e) => props.onEnter(e)}
            onPointerLeave={() => props.onLeave()}
            // Esc 收起，Tab 从标签接着往下走
            onKeyDown={(e) => {
                if (e.key !== "Escape" && e.key !== "Tab") return;
                e.stopPropagation();
                if (e.key === "Escape") e.preventDefault();
                props.onBack();
            }}
        >
            <Show when={elsewhere(blocks(), cites()[0].paper)}>
                {(paper) => (
                    <p class="bk-cite-paper">
                        <Title
                            text={titleOf(paper(), currentLang() === "zh")}
                        />
                    </p>
                )}
            </Show>
            <Quotes backed={props.backed} evidence={props.evidence} />
            <div class="bk-cite-foot">
                <p>{foot()}</p>
                <Show when={action()}>
                    {(label) => (
                        <button
                            ref={(el) => (go = el)}
                            type="button"
                            class="ui-link"
                            onClick={() => props.onGo()}
                        >
                            {label()}
                        </button>
                    )}
                </Show>
            </div>
        </div>
    );
}
