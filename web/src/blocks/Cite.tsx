// 出处标签：安静地跟在数字或句子后面。停一会儿看原文那句，点一下打开那一页。

import { For, Match, onCleanup, onMount, Show, Switch } from "solid-js";
import { Portal } from "solid-js/web";
import type { Cite } from "../api/client";
import { titleOf } from "../explore/papers";
import { currentLang } from "../i18n";
import { play, QUICK } from "../motion/spring";
import { createHoverCard } from "../ui/hover";
import { place } from "../ui/Popover";
import Title from "../ui/Title";
import {
    citeLabel,
    elsewhere,
    openCite,
    sameTarget,
    shortName,
    targetOf,
    useBlocks,
    type BlockContext,
    type BlockSurroundings,
    type Naming,
} from "./context";
import { evidenceOf, type Evidence } from "./evidence";
import { textWidth } from "./plot";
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
            <Show when={elsewhere(blocks(), first().paper)}>
                {(paper) => (
                    <p class="bk-cite-paper">
                        <Title
                            text={titleOf(paper(), currentLang() === "zh")}
                        />
                    </p>
                )}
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

interface ChipProps extends Naming {
    cite: Cite | readonly Cite[];
    about?: About;
    /** 前面的全角标点右边本来就空着，不再加空格 */
    tight?: boolean;
}

export default function CiteChip(props: ChipProps) {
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
            {(first) => {
                const label = () => citeLabel(blocks(), first(), props);
                return (
                    <>
                        {/* 用空格而不用外边距：标签折到下一行时，行首不会多出一截 */}
                        {props.tight ? "" : " "}
                        <button
                            ref={(el) => (chip = el)}
                            type="button"
                            class="bk-cite"
                            data-lit={
                                first().paper === blocks().lit || undefined
                            }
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
                            <Show when={label().name}>
                                {(name) => (
                                    <>
                                        <span class="bk-cite-name">
                                            {name()}
                                        </span>{" "}
                                    </>
                                )}
                            </Show>
                            {label().place}
                        </button>
                        <Show when={card.shown()}>
                            {(shown) => (
                                // 面板是模态的，挂在它外面的卡片点不动
                                <Portal
                                    mount={
                                        chip.closest("dialog") ?? document.body
                                    }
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
                );
            }}
        </Show>
    );
}

/** 标签连同它前面的空占多宽；论文名太长时照 .bk-cite-name 截断 */
export function chipWidth(
    context: BlockSurroundings,
    cite: Cite,
    naming: Naming,
): number {
    const { name, place } = citeLabel(context, cite, naming);
    const label = textWidth(place, 11) + 14;
    return name ? label + Math.min(textWidth(name, 11), 14 * 11) + 4 : label;
}

/** 读屏软件念的论文名；只谈一篇的页面里不必处处念一遍题目 */
const nameOf = (context: BlockContext, cite: Cite) => {
    const paper = elsewhere(context, cite.paper);
    return paper ? shortName(paper) : "";
};

/** 同一页的几处并成一处，一篇论文的几页按先后排，免得一句话后面跟着几个一样的页码 */
export function merged(cites: readonly Cite[]): Cite[][] {
    const papers = new Map<string, Map<number, Cite[]>>();
    for (const cite of cites) {
        const pages = papers.get(cite.paper) ?? new Map<number, Cite[]>();
        const page = cite.page ?? 0;
        papers.set(
            cite.paper,
            pages.set(page, [...(pages.get(page) ?? []), cite]),
        );
    }
    return [...papers.values()].flatMap((pages) =>
        [...pages].sort(([a], [b]) => a - b).map(([, group]) => group),
    );
}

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
