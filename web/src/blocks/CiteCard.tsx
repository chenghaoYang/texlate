// 出处的卡片：原文里的那一句，上下文或截图，以及核对到了哪一步。

import { For, Match, onCleanup, onMount, Show, Switch } from "solid-js";
import { titleOf } from "../explore/papers";
import { currentLang } from "../i18n";
import { play, QUICK } from "../motion/spring";
import { place } from "../ui/Popover";
import Title from "../ui/Title";
import { numeral, saidIn, standing, type Backed } from "./backing";
import { elsewhere, useBlocks } from "./context";
import type { Evidence } from "./evidence";
import { langOf } from "./prose";
import { s } from "./strings";

/** 一张卡片最多列几句引文 */
const QUOTES = 3;

interface Source extends Backed {
    /** 只有一句引文时，它的前后文或原文截图 */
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
function Quote(props: { text: string; numbers: readonly string[] }) {
    const parts = () => {
        const found = finder(props.numbers);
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

const Quotes = (props: Source) => {
    const image = () =>
        props.evidence && "image" in props.evidence && props.evidence.image;
    const passage = () =>
        props.evidence && "passage" in props.evidence && props.evidence.passage;
    const numbers = () => saidIn(props).map(({ written }) => written);
    return (
        <Switch
            fallback={
                <For
                    each={props.cites
                        .filter((cite) => cite.quote)
                        .slice(0, QUOTES)}
                >
                    {(cite) => (
                        <blockquote lang={langOf(cite.quote)}>
                            <Quote text={cite.quote} numbers={numbers()} />
                        </blockquote>
                    )}
                </For>
            }
        >
            <Match when={image()}>
                {(url) => (
                    <img
                        class="paper-figure"
                        src={url()}
                        alt={props.cites[0].quote}
                    />
                )}
            </Match>
            <Match when={passage()}>
                {(found) => (
                    <>
                        <blockquote lang={langOf(found().quote)}>
                            {found().before}
                            <Quote text={found().quote} numbers={numbers()} />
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
};

export default function CiteCard(
    props: Source & {
        id: string;
        anchor: Element;
        /** 用键盘打开的不做动画 */
        still: boolean;
        /** 卡片里那个按钮的字，点了才去原文；没有时点标签就过去 */
        action?: string;
        ref(el: HTMLDivElement): void;
        onEnter(e: PointerEvent): void;
        onLeave(): void;
        /** 去原文 */
        onGo(): void;
        /** 收起，回到标签上 */
        onBack(): void;
    },
) {
    let root!: HTMLDivElement;
    let go: HTMLButtonElement | undefined;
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
        if (props.still) go?.focus();
        else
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
            role={props.action ? "dialog" : "tooltip"}
            aria-label={props.action && standing(props)}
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
            <Show when={elsewhere(blocks(), first().paper)}>
                {(paper) => (
                    <p class="bk-cite-paper">
                        <Title
                            text={titleOf(paper(), currentLang() === "zh")}
                        />
                    </p>
                )}
            </Show>
            <Quotes
                cites={props.cites}
                evidence={props.evidence}
                says={props.says}
            />
            <div class="bk-cite-foot">
                <p>
                    {standing(props)}
                    {rest() > 0 ? ` · ${s.moreQuotes(rest())}` : ""}
                </p>
                <Show when={props.action}>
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
