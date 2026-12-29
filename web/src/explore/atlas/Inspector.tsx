// 信息栏：选中了什么，它和别的怎么相连，接下来能做什么。
// 一篇、两篇、一片、一座岛和一处空白各有一种内容，外框相同。

import {
    createEffect,
    createMemo,
    createSignal,
    For,
    Match,
    on,
    onMount,
    Show,
    Switch,
    type JSX,
} from "solid-js";
import CiteChip, { merged } from "../../blocks/Cite";
import { BlockScope } from "../../blocks/context";
import Icon from "../../components/Icon";
import { currentLang } from "../../i18n";
import { a } from "../../library/strings";
import { play, QUICK } from "../../motion/spring";
import PaperFace from "../../paper/PaperFace";
import { showMenu, type MenuEntry } from "../../ui/menu";
import Title from "../../ui/Title";
import { dragPapers, isSaved, toggleSaved } from "../papers";
import {
    ask,
    askGap,
    askIsle,
    compare,
    groupable,
    readOn,
    regroup,
} from "./actions";
import {
    KINDS,
    otherEnd,
    type Chart,
    type Gap,
    type Isle,
    type Paper,
    type Tie,
} from "./chart";
import { gistOf } from "./gist";
import { MOST_TIES, type Choice, type Model } from "./model";
import { PaperRow, Swatch } from "./parts";
import { tieNote, tieWhy } from "./scene";
import { kindName, s, spanText } from "./strings";
import "../../blocks/blocks.css";

interface Shared {
    chart: Chart;
    model: Model;
    /** 换成选中另一样东西，并让它进入视野 */
    go(choice: Choice): void;
    /** 在地图里找这个词 */
    search(word: string): void;
    /** 对这几篇能做的其他事，菜单从 at 弹出 */
    menu(papers: readonly Paper[], at: Element): MenuEntry[];
}

const hueOf = (chart: Chart, paper: Paper) => chart.isles[paper.isle].hue;

function Rows(props: Shared & { papers: readonly Paper[]; title: string }) {
    return (
        <section>
            <h3>{props.title}</h3>
            <For each={props.papers}>
                {(paper) => (
                    <PaperRow
                        paper={paper}
                        hue={hueOf(props.chart, paper)}
                        model={props.model}
                        onPick={(paper) =>
                            props.go({ kind: "papers", papers: [paper] })
                        }
                    />
                )}
            </For>
        </section>
    );
}

const More = (props: Shared & { papers: readonly Paper[] }) => (
    <button
        type="button"
        class="ui-icon"
        aria-label={s.more}
        aria-haspopup="menu"
        onClick={({ currentTarget }) =>
            showMenu(currentTarget, props.menu(props.papers, currentTarget))
        }
    >
        <Icon name="moreHorizontal" size={18} />
    </button>
);

/** 这条关系是照哪几句原话说的 */
const Proof = (props: { tie: Tie }) => (
    <Show when={props.tie.evidence.length}>
        <p class="atlas-proof">
            <For each={merged(props.tie.evidence)}>
                {(cites) => <CiteChip cite={cites} named />}
            </For>
        </p>
    </Show>
);

/** 先给一句话贡献，点「更多」再看整段 */
function Gist(props: { text: string }) {
    const [open, setOpen] = createSignal(false);
    const gist = createMemo(() => gistOf(props.text));
    return (
        <p class="atlas-gist">
            {open() ? props.text : gist().line}
            <Show when={gist().more}>
                <button
                    type="button"
                    class="ui-link"
                    aria-expanded={open()}
                    onClick={() => setOpen(!open())}
                >
                    {open() ? s.less : s.more}
                </button>
            </Show>
        </p>
    );
}

function OnePaper(props: Shared & { paper: Paper }) {
    const zh = currentLang() === "zh";
    const card = () => props.paper.card;
    const isle = () => props.chart.isles[props.paper.isle];
    const total = () =>
        props.chart.ties[props.paper.index].filter((tie) =>
            props.model.present().has(otherEnd(tie, props.paper)),
        ).length;
    const groups = createMemo(() => {
        const cites = (tie: Tie) => tie.kind === "cites";
        const out = (tie: Tie) => tie.from === props.paper;
        const ties = props.model.ties();
        return [
            { title: s.together, ties: ties.filter((tie) => !cites(tie)) },
            { title: s.cites, ties: ties.filter((t) => cites(t) && out(t)) },
            {
                title: s.citedByIt,
                ties: ties.filter((t) => cites(t) && !out(t)),
            },
        ].filter((group) => group.ties.length);
    });
    return (
        <>
            <button
                type="button"
                class="atlas-origin"
                onClick={() => props.go({ kind: "isle", isle: isle() })}
            >
                <Swatch hue={isle().hue} />
                {isle().name}
            </button>
            <div
                class="atlas-paper"
                draggable="true"
                onDragStart={(e) => dragPapers(e, [card()])}
            >
                <PaperFace paper={card()} />
                <div>
                    <h2>
                        <Title text={props.paper.title} />
                    </h2>
                    <Show when={zh && card().title_zh}>
                        <p lang="en">{card().title}</p>
                    </Show>
                </div>
            </div>
            <p class="atlas-facts">
                {[
                    props.paper.alias,
                    s.authors(card().authors),
                    props.paper.month === undefined
                        ? s.undated
                        : spanText([props.paper.month, props.paper.month]),
                    kindName[props.paper.kind],
                ]
                    .filter(Boolean)
                    .join(" · ")}
            </p>
            <div class="atlas-actions">
                <button
                    type="button"
                    class="ui-pill solid lg"
                    onClick={() => readOn(props.paper)}
                >
                    {card().task_id ? s.read : s.translate}
                </button>
                <Show when={!card().task_id}>
                    <button
                        type="button"
                        class="ui-pill lg"
                        classList={{ on: isSaved(card()) }}
                        aria-pressed={isSaved(card())}
                        onClick={() => void toggleSaved(card())}
                    >
                        {isSaved(card()) ? s.saved : s.save}
                    </button>
                </Show>
                <button
                    type="button"
                    class="ui-pill lg"
                    onClick={() => ask([props.paper])}
                >
                    {a.askShort}
                </button>
                <More {...props} papers={[props.paper]} />
            </div>
            <Show when={card().summary || card().abstract}>
                {(text) => <Gist text={text()} />}
            </Show>
            <Show when={props.paper.cited}>
                {(count) => <p class="atlas-facts">{s.citedBy(count())}</p>}
            </Show>
            <For
                each={groups()}
                fallback={<p class="atlas-facts">{s.noRelations}</p>}
            >
                {(group) => (
                    <section>
                        <h3>{group.title}</h3>
                        <For each={group.ties}>
                            {(tie) => {
                                const other = otherEnd(tie, props.paper);
                                return (
                                    <>
                                        <PaperRow
                                            paper={other}
                                            hue={hueOf(props.chart, other)}
                                            model={props.model}
                                            note={tieWhy(tie, props.paper)}
                                            onPick={(paper) =>
                                                props.go({
                                                    kind: "papers",
                                                    papers: [paper],
                                                })
                                            }
                                        />
                                        <Proof tie={tie} />
                                    </>
                                );
                            }}
                        </For>
                    </section>
                )}
            </For>
            <Show when={total() > MOST_TIES}>
                <p class="atlas-facts">
                    {s.moreRelations(total() - MOST_TIES)}
                </p>
            </Show>
        </>
    );
}

function TwoPapers(props: Shared & { papers: readonly [Paper, Paper] }) {
    /** 从第一篇走到第二篇途经的论文，以及到下一篇的关系 */
    const stops = createMemo(() => {
        const path = props.model.path();
        if (!path) return undefined;
        let at = props.papers[0];
        const list: { paper: Paper; tie?: Tie }[] = [];
        for (const tie of path) {
            list.push({ paper: at, tie });
            at = otherEnd(tie, at);
        }
        return [...list, { paper: at }];
    });
    return (
        <>
            <h2>{s.link}</h2>
            <p class="atlas-facts">
                {!stops()
                    ? s.noLink
                    : stops()!.length > 2
                      ? s.linkSteps(stops()!.length - 2)
                      : s.linkDirect}
            </p>
            <div class="atlas-actions">
                <button
                    type="button"
                    class="ui-pill solid lg"
                    onClick={() => ask(props.papers, s.askLink)}
                >
                    {s.askLinkShort}
                </button>
                <button
                    type="button"
                    class="ui-pill lg"
                    onClick={() => compare(props.papers)}
                >
                    {a.compareShort}
                </button>
                <More {...props} />
            </div>
            <ol class="atlas-chain">
                <For each={stops() ?? props.papers.map((paper) => ({ paper }))}>
                    {(stop: { paper: Paper; tie?: Tie }) => (
                        <li>
                            <PaperRow
                                paper={stop.paper}
                                hue={hueOf(props.chart, stop.paper)}
                                model={props.model}
                                onPick={(paper) =>
                                    props.go({
                                        kind: "papers",
                                        papers: [paper],
                                    })
                                }
                            />
                            <Show when={stop.tie}>
                                {(tie) => (
                                    <>
                                        <p>{tieNote(tie(), tie().from)}</p>
                                        <Proof tie={tie()} />
                                    </>
                                )}
                            </Show>
                        </li>
                    )}
                </For>
            </ol>
        </>
    );
}

function ManyPapers(props: Shared & { papers: readonly Paper[] }) {
    return (
        <>
            <h2>{a.picked(props.papers.length)}</h2>
            <div class="atlas-actions">
                <button
                    type="button"
                    class="ui-pill solid lg"
                    onClick={() => compare(props.papers)}
                >
                    {a.compareShort}
                </button>
                <button
                    type="button"
                    class="ui-pill lg"
                    onClick={() => ask(props.papers)}
                >
                    {a.askShort}
                </button>
                <Show when={groupable(props.papers)}>
                    <button
                        type="button"
                        class="ui-pill lg"
                        aria-haspopup="menu"
                        onClick={(e) => regroup(props.papers, e.currentTarget)}
                    >
                        {s.moveTo}
                    </button>
                </Show>
                <More {...props} />
            </div>
            <section>
                <For each={props.papers}>
                    {(paper) => (
                        <div class="atlas-picked">
                            <PaperRow
                                paper={paper}
                                hue={hueOf(props.chart, paper)}
                                model={props.model}
                                onPick={(paper) =>
                                    props.go({
                                        kind: "papers",
                                        papers: [paper],
                                    })
                                }
                            />
                            <button
                                type="button"
                                class="ui-icon"
                                aria-label={s.dropOne}
                                onClick={() => props.model.toggle(paper)}
                            >
                                <Icon name="close" size={11} />
                            </button>
                        </div>
                    )}
                </For>
            </section>
        </>
    );
}

function OneIsle(props: Shared & { isle: Isle }) {
    const here = () =>
        props.isle.papers.filter((paper) => props.model.present().has(paper));
    return (
        <>
            <span class="atlas-origin">
                <Swatch hue={props.isle.hue} />
                {props.isle.field || s.direction}
            </span>
            <h2>
                <Title text={props.isle.label} />
            </h2>
            <p class="atlas-facts">
                {KINDS.map((kind) => ({
                    kind,
                    count: here().filter((paper) => paper.kind === kind).length,
                }))
                    .filter(({ count }) => count)
                    .map(({ kind, count }) => s.ofKind(kindName[kind], count))
                    .join(" · ")}
            </p>
            <Show when={props.isle.summary}>
                <p class="atlas-gist">{props.isle.summary}</p>
            </Show>
            <div class="atlas-actions">
                <button
                    type="button"
                    class="ui-pill solid lg"
                    onClick={() => askIsle(props.isle)}
                >
                    {s.isleAsk}
                </button>
            </div>
            <Show when={props.isle.keywords.length}>
                <section>
                    <h3>{s.keywords}</h3>
                    <div class="atlas-words">
                        <For each={props.isle.keywords}>
                            {(word) => (
                                <button
                                    type="button"
                                    class="ui-pill"
                                    onClick={() => props.search(word)}
                                >
                                    {word}
                                </button>
                            )}
                        </For>
                    </div>
                </section>
            </Show>
            <Rows {...props} title={s.isleList} papers={here()} />
        </>
    );
}

function OneGap(props: Shared & { gap: Gap }) {
    return (
        <>
            <span class="atlas-origin">{s.gap}</span>
            <h2>
                <Title text={props.gap.title} />
            </h2>
            <p class="atlas-between">
                <For each={props.gap.isles}>
                    {(isle) => (
                        <button
                            type="button"
                            onClick={() => props.go({ kind: "isle", isle })}
                        >
                            <Swatch hue={isle.hue} />
                            {isle.name}
                        </button>
                    )}
                </For>
            </p>
            <p class="atlas-gist">{props.gap.text}</p>
            <section class="atlas-question">
                <h3>{s.gapQuestion}</h3>
                <p>{props.gap.question}</p>
                <button
                    type="button"
                    class="ui-pill solid lg"
                    onClick={() => askGap(props.gap)}
                >
                    {s.gapAsk}
                </button>
            </section>
            <Rows {...props} title={s.gapPapers} papers={props.gap.papers} />
        </>
    );
}

export default function Inspector(
    props: Shared & {
        choice: Choice;
        /** 本来就开着，不做进场动画 */
        still: boolean;
    },
) {
    let panel!: HTMLElement;
    let scroller!: HTMLDivElement;
    const papers = () =>
        props.choice.kind === "papers" ? props.choice.papers : [];
    const cards = createMemo(() => ({
        papers: Object.fromEntries(
            props.chart.papers.map(({ key, card }) => [key, card]),
        ),
    }));
    onMount(() => {
        if (props.still) return;
        play(
            panel,
            [
                { opacity: 0, transform: "translateX(20px)" },
                { opacity: 1, transform: "none" },
            ],
            QUICK,
        );
    });
    // 换了一样东西，从头看起
    createEffect(
        on(
            () => props.choice,
            () => (scroller.scrollTop = 0),
            { defer: true },
        ),
    );
    const body = (): JSX.Element => (
        <Switch>
            <Match when={papers().length === 1 && papers()[0]} keyed>
                {(paper) => <OnePaper {...props} paper={paper} />}
            </Match>
            <Match when={papers().length === 2}>
                <TwoPapers
                    {...props}
                    papers={papers() as unknown as [Paper, Paper]}
                />
            </Match>
            <Match when={papers().length > 2}>
                <ManyPapers {...props} papers={papers()} />
            </Match>
            <Match when={props.choice.kind === "isle" && props.choice.isle}>
                {(isle) => <OneIsle {...props} isle={isle()} />}
            </Match>
            <Match when={props.choice.kind === "gap" && props.choice.gap}>
                {(gap) => <OneGap {...props} gap={gap()} />}
            </Match>
        </Switch>
    );
    return (
        <aside
            ref={(el) => (panel = el)}
            class="atlas-panel ui-glass"
            aria-label={s.panel}
        >
            <div ref={(el) => (scroller = el)} class="atlas-panel-scroll">
                <BlockScope value={cards}>{body()}</BlockScope>
            </div>
            <button
                type="button"
                class="ui-icon atlas-panel-close"
                aria-label={s.close}
                onClick={() => props.model.setChoice(undefined)}
            >
                <Icon name="close" size={13} />
            </button>
        </aside>
    );
}
