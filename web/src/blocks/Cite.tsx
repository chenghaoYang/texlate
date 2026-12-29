// 出处标签：安静地跟在数字或句子后面。停一会儿看原文那句，点一下打开那一页。

import { For, Match, onCleanup, onMount, Show, Switch } from "solid-js";
import { Portal } from "solid-js/web";
import type { Cite } from "../api/client";
import { play, QUICK } from "../motion/spring";
import { createHoverCard } from "../ui/hover";
import { place } from "../ui/Popover";
import {
    citeLabel,
    openCite,
    paperOf,
    sameTarget,
    shortName,
    targetOf,
    useBlocks,
    type BlockContext,
} from "./context";
import { evidenceOf, type Evidence } from "./evidence";
import { langOf } from "./prose";
import { s } from "./strings";

/** 一张卡片最多列几句引文 */
const QUOTES = 3;

let ids = 0;

/** 出处管的是什么：一个数字，还是整张图的数据；缺省时是一句话 */
export type About = "number" | "chart";

interface Source {
    /** 都在同一页的引文，一个或几个 */
    cites: readonly Cite[];
    /** 只有一句引文时，它的前后文或原文截图 */
    evidence?: Evidence;
    about?: About;
}

/** 核对到了哪一步：句子、数字，或者整张图的数 */
function standing({ cites, about }: Source): string {
    const { page } = cites[0];
    const numbers = cites.every((cite) => cite.numbers);
    if (about === "chart")
        return numbers ? s.chartPrinted(page) : s.dataFrom(page);
    if (numbers) return s.foundNumbers(page);
    return about === "number" ? s.numberNearby(page) : s.found(page);
}

const Quotes = (props: Source) => {
    const image = () =>
        props.evidence && "image" in props.evidence && props.evidence.image;
    const passage = () =>
        props.evidence && "passage" in props.evidence && props.evidence.passage;
    return (
        <Switch
            fallback={
                <For each={props.cites.slice(0, QUOTES)}>
                    {(cite) => (
                        <blockquote lang={langOf(cite.quote)}>
                            <mark>{cite.quote}</mark>
                        </blockquote>
                    )}
                </For>
            }
        >
            <Match when={image()}>
                {(url) => <img src={url()} alt={props.cites[0].quote} />}
            </Match>
            <Match when={passage()}>
                {(found) => (
                    <>
                        <blockquote lang={langOf(found().quote)}>
                            {found().before} <mark>{found().quote}</mark>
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

function Card(
    props: Source & {
        id: string;
        anchor: Element;
        /** 用键盘打开的不做动画 */
        still: boolean;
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
            role={blocks().citeAction ? "dialog" : "tooltip"}
            aria-label={blocks().citeAction && standing(props)}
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
            <Show when={paperOf(blocks(), first().paper)}>
                {(paper) => <p class="bk-cite-paper">{shortName(paper())}</p>}
            </Show>
            <Quotes cites={props.cites} evidence={props.evidence} />
            <div class="bk-cite-foot">
                <p>
                    {standing(props)}
                    {rest() > 0 ? ` · ${s.moreQuotes(rest())}` : ""}
                </p>
                <Show when={blocks().citeAction}>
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

export default function CiteChip(props: {
    cite: Cite | readonly Cite[];
    about?: About;
    /** 要不要写论文的名字；缺省时同一块里只写第一次 */
    named?: boolean;
    /** 前面的全角标点右边本来就空着，不再加空格 */
    tight?: boolean;
}) {
    const blocks = useBlocks();
    const id = `bk-cite-${++ids}`;
    const cites = () => [props.cite].flat().filter((cite) => cite.found);
    let chip!: HTMLButtonElement;
    let panel: HTMLDivElement | undefined;
    const card = createHoverCard<Evidence>({
        trigger: () => chip,
        panel: () => panel,
        load: async () => {
            const [only, ...more] = cites();
            return more.length ? undefined : evidenceOf(blocks(), only);
        },
    });
    const go = () => {
        card.close();
        openCite(blocks(), cites());
    };
    return (
        <Show when={cites()[0]}>
            {(first) => (
                <>
                    {/* 用空格而不用外边距：标签折到下一行时，行首不会多出一截 */}
                    {props.tight ? "" : " "}
                    <button
                        ref={(el) => (chip = el)}
                        type="button"
                        class="bk-cite"
                        data-lit={first().paper === blocks().lit || undefined}
                        aria-current={
                            cites().some((cite) =>
                                sameTarget(cite, blocks().active),
                            ) || undefined
                        }
                        aria-describedby={card.shown() ? id : undefined}
                        aria-haspopup={
                            blocks().citeAction ? "dialog" : undefined
                        }
                        aria-expanded={
                            blocks().citeAction ? !!card.shown() : undefined
                        }
                        aria-label={s.openCite(
                            nameOf(blocks(), first()),
                            first().page,
                        )}
                        onPointerEnter={(e) => {
                            card.enter(e);
                            blocks().onPoint?.(targetOf(first()));
                        }}
                        onPointerMove={card.enter}
                        onPointerLeave={() => {
                            card.leave();
                            blocks().onPoint?.();
                        }}
                        onBlur={(e) => {
                            const to = e.relatedTarget;
                            if (to instanceof Node && panel?.contains(to))
                                return;
                            if (card.shown()?.byKey) card.close();
                        }}
                        // 空格看原句，回车打开那一页
                        onKeyDown={(e) => {
                            if (e.key !== " ") return;
                            e.preventDefault();
                            card.toggle();
                        }}
                        onKeyUp={(e) => e.key === " " && e.preventDefault()}
                        onClick={(e) => {
                            e.stopPropagation();
                            if (blocks().citeAction)
                                card.toggle(e.detail === 0);
                            else go();
                        }}
                    >
                        {citeLabel(
                            blocks(),
                            first(),
                            props.named ?? !!blocks().named?.has(first()),
                        )}
                    </button>
                    <Show when={card.shown()}>
                        {(shown) => (
                            // 面板是模态的，挂在它外面的卡片点不动
                            <Portal
                                mount={chip.closest("dialog") ?? document.body}
                            >
                                <Card
                                    ref={(el) => (panel = el)}
                                    cites={cites()}
                                    evidence={shown().content}
                                    about={props.about}
                                    id={id}
                                    anchor={chip}
                                    still={shown().byKey}
                                    onEnter={card.enter}
                                    onLeave={card.leave}
                                    onGo={go}
                                    onBack={() => {
                                        card.close();
                                        chip.focus({ preventScroll: true });
                                    }}
                                />
                            </Portal>
                        )}
                    </Show>
                </>
            )}
        </Show>
    );
}

const nameOf = (context: BlockContext, cite: Cite) => {
    const paper = paperOf(context, cite.paper);
    return paper ? shortName(paper) : "";
};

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
