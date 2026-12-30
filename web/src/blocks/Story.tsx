// 以文字为主的几种块：时间线、谱系树、论文清单、摘录与提示。

import { createMemo, createSignal, For, Show } from "solid-js";
import type {
    CalloutBlock,
    PapersBlock,
    QuoteBlock,
    TimelineBlock,
    TreeBlock,
} from "../api/client";
import PaperLockup from "../paper/PaperLockup";
import Title from "../ui/Title";
import { Omitted } from "./Chart";
import CiteChip from "./Cite";
import { paperOf, useBlocks } from "./context";
import { createWidth } from "./focus";
import Heading from "./Heading";
import { yearOf } from "./numbers";
import PaperName from "./PaperName";
import { langOf } from "./prose";
import { Inline, Rich } from "./Rich";
import { s } from "./strings";

// ---------------------------------------------------------------- 时间线

/** 相邻两件事隔得越久，中间空得越多；日期读不懂时等距 */
export function paces(dates: readonly string[]): number[] {
    const years = dates.map(yearOf);
    if (years.some((year) => year === undefined)) return dates.map(() => 0);
    const steps = years.map((year, i) =>
        i ? Math.abs(year! - years[i - 1]!) : 0,
    );
    const longest = Math.max(...steps);
    return steps.map((step) => (longest ? Math.sqrt(step / longest) : 0));
}

export function Timeline(props: { block: TimelineBlock }) {
    const blocks = useBlocks();
    const pace = createMemo(() =>
        paces(props.block.items.map((item) => item.date)),
    );
    return (
        <figure class="bk-timeline">
            <Heading text={props.block.title} />
            <ol>
                <For each={props.block.items}>
                    {(item, i) => (
                        <li style={{ "--pace": pace()[i()] }}>
                            <time>{item.date}</time>
                            <i aria-hidden="true" />
                            <div>
                                <p class="bk-event">
                                    <Show
                                        when={
                                            item.paper
                                                ? paperOf(blocks(), item.paper)
                                                : undefined
                                        }
                                        fallback={<Title text={item.title} />}
                                    >
                                        {(paper) => (
                                            <PaperName
                                                paper={paper()}
                                                label={item.title}
                                            />
                                        )}
                                    </Show>
                                </p>
                                <Show when={item.detail || item.cite}>
                                    <p class="bk-event-text">
                                        <Inline
                                            text={item.detail}
                                            cite={item.cite}
                                            of={item.paper}
                                            beside={[item.title]}
                                        />
                                    </p>
                                </Show>
                            </div>
                        </li>
                    )}
                </For>
            </ol>
            <Omitted count={props.block.omitted} />
        </figure>
    );
}

// ---------------------------------------------------------------- 谱系树

type Node = TreeBlock["root"];

const countOf = (node: Node): number =>
    1 + node.children.reduce((sum, child) => sum + countOf(child), 0);
const levelsOf = (node: Node): number =>
    1 + Math.max(0, ...node.children.map(levelsOf));

function Branch(props: { node: Node; depth: number; folded: boolean }) {
    const blocks = useBlocks();
    // eslint-disable-next-line solid/reactivity -- 只决定一开始展不展开，此后由读者自己开合
    const [open, setOpen] = createSignal(!props.folded || !props.depth);
    const paper = () =>
        props.node.paper ? paperOf(blocks(), props.node.paper) : undefined;
    return (
        <li
            role="treeitem"
            aria-expanded={props.node.children.length ? open() : undefined}
        >
            <div class="bk-twig" data-depth={props.depth}>
                <span class="bk-twig-text">
                    <b>
                        <Show
                            when={paper()}
                            fallback={<Title text={props.node.label} />}
                        >
                            {(card) => (
                                <PaperName
                                    paper={card()}
                                    label={props.node.label}
                                />
                            )}
                        </Show>
                        <Show
                            when={props.depth > 0 && props.node.children.length}
                        >
                            <button
                                type="button"
                                class="bk-fold"
                                classList={{ folded: !open() }}
                                data-no-copy
                                title={open() ? s.fold : s.unfold}
                                onClick={() => setOpen((on) => !on)}
                            >
                                {open() ? "−" : `+${countOf(props.node) - 1}`}
                            </button>
                        </Show>
                    </b>
                    <Show when={props.node.detail || props.node.cite}>
                        <small>
                            <Inline
                                text={props.node.detail}
                                cite={props.node.cite}
                                of={props.node.paper}
                                beside={[props.node.label]}
                            />
                        </small>
                    </Show>
                </span>
            </div>
            <Show when={open() && props.node.children.length}>
                <ul role="group">
                    <For each={props.node.children}>
                        {(child) => (
                            <Branch
                                node={child}
                                depth={props.depth + 1}
                                folded={props.folded}
                            />
                        )}
                    </For>
                </ul>
            </Show>
        </li>
    );
}

/** 超过这么多节点时先只展开第一层 */
const FOLD_ABOVE = 28;
/** 从左到右排时，每层至少这么宽，两层之间隔这么远；放不下就缩进成提纲 */
const LEVEL = 120;
const GAP = 44;

export function Tree(props: { block: TreeBlock }) {
    let figure!: HTMLElement;
    const width = createWidth(() => figure);
    const levels = createMemo(() => levelsOf(props.block.root));
    const spread = () => (width() + GAP) / Math.max(3, levels()) >= LEVEL + GAP;
    return (
        <figure
            ref={(el) => (figure = el)}
            class="bk-tree"
            classList={{ spread: spread() }}
            style={{ "--levels": levels(), "--gap": `${GAP}px` }}
        >
            <Heading text={props.block.title} />
            <ul role="tree" aria-label={props.block.title}>
                <Branch
                    node={props.block.root}
                    depth={0}
                    folded={countOf(props.block.root) > FOLD_ABOVE}
                />
            </ul>
        </figure>
    );
}

// ---------------------------------------------------------------- 论文清单

export function Papers(props: { block: PapersBlock }) {
    const blocks = useBlocks();
    return (
        <section class="bk-papers">
            <Heading text={props.block.title} />
            <div>
                <For each={props.block.items}>
                    {(item) => (
                        <Show
                            when={paperOf(blocks(), item.paper)}
                            fallback={
                                <p class="ui-note">
                                    {s.noPaper}
                                    {s.colon}
                                    {item.reason}
                                </p>
                            }
                        >
                            {(paper) => (
                                <PaperLockup
                                    paper={paper()}
                                    note={
                                        <Inline
                                            text={item.reason}
                                            cite={item.cite}
                                            of={item.paper}
                                        />
                                    }
                                />
                            )}
                        </Show>
                    )}
                </For>
            </div>
            <Omitted count={props.block.omitted} />
        </section>
    );
}

// ---------------------------------------------------------------- 摘录与提示

export function Quote(props: { block: QuoteBlock }) {
    const blocks = useBlocks();
    const paper = () => paperOf(blocks(), props.block.cite.paper);
    return (
        <figure
            class="bk-quote"
            classList={{ paired: !!props.block.translation }}
        >
            <blockquote lang={langOf(props.block.text)}>
                <p>{props.block.text}</p>
            </blockquote>
            <Show when={props.block.translation}>
                <p class="bk-quote-zh">
                    <Inline text={props.block.translation} />
                </p>
            </Show>
            <figcaption>
                <Show when={!props.block.cite.found && paper()}>
                    {(card) => <PaperName paper={card()} />}
                </Show>
                <CiteChip cite={props.block.cite} />
            </figcaption>
        </figure>
    );
}

export function Callout(props: { block: CalloutBlock }) {
    return (
        <aside class="bk-callout" data-tone={props.block.tone}>
            <p class="bk-tone">{s.tones[props.block.tone]}</p>
            <div>
                <Show when={props.block.title}>
                    <h3>
                        <Title text={props.block.title} />
                    </h3>
                </Show>
                <Rich text={props.block.text} cites={props.block.cites} />
            </div>
        </aside>
    );
}
