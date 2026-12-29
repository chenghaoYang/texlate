// 一篇精读的正文，按一篇短文来排：结论用大字，关键数字紧跟其后，其余各节有小标题。
// 写作途中写好一段显示一段，已显示的不再挪动。

import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js";
import type { InsightReading, InsightSection } from "../api/client";
import { BlockList, type BlockContext } from "../blocks/BlockView";
import CiteChip, { merged } from "../blocks/Cite";
import { BlockScope } from "../blocks/context";
import { currentLang } from "../i18n";
import { Empty } from "../ui/controls";
import Title from "../ui/Title";
import {
    agentName,
    chosenAgent,
    createElapsed,
    isLive,
    nameOf,
    stepOf,
    type Reading,
    type View,
} from "./reading";
import { s } from "./strings";

/** 过了这么多秒才显示用时，短的等待不必提 */
const LONG_WAIT = 5;
/** 想了多少词元只说个大概，免得数字一直跳 */
const ROUGH = 100;
/** 大段文字超过这么多字才收起来，再短就一眼看得完 */
const GLANCE = 120;

const dayOf = (seconds: number): string =>
    new Intl.DateTimeFormat(currentLang() === "zh" ? "zh-CN" : "en-US", {
        year:
            new Date(seconds * 1000).getFullYear() === new Date().getFullYear()
                ? undefined
                : "numeric",
        month: "long",
        day: "numeric",
    }).format(seconds * 1000);

/** 结论与关键数字本身就是开头，不必再加小标题 */
const untitled = (section: InsightSection) =>
    section.name === "claim" || section.name === "numbers";

const proseOf = (section: InsightSection) =>
    section.blocks.filter((block) => block.type === "prose");

/** 正在看的那处出处在不在这一节里 */
const holds = (section: InsightSection, { active }: BlockContext): boolean =>
    proseOf(section).some(({ cites }) =>
        cites.some(
            ({ page, quote }) =>
                page === active?.page && quote === active.quote,
        ),
    );

/** 结论的第一段按标题来排：大字，放不下时先在分句处换行。其余几段照正文排 */
function Verdict(props: { section: InsightSection; context: BlockContext }) {
    const parts = createMemo(() => {
        const [first, ...others] = props.section.blocks;
        if (first?.type !== "prose") return undefined;
        const [title, ...rest] = first.text.split(/\n\s*\n/);
        const cites = [...title.matchAll(/\[(\d{1,2})\]/g)].flatMap(
            ([, mark]) => first.cites[Number(mark) - 1] ?? [],
        );
        return {
            title: title
                .replace(/\s?\[\d{1,2}\]|\*\*/g, "")
                .replace(/\\([\\`*_$<~])/g, "$1"),
            cites: merged(cites),
            rest: [
                ...(rest.length ? [{ ...first, text: rest.join("\n\n") }] : []),
                ...others,
            ],
        };
    });
    return (
        <Show
            when={parts()}
            fallback={
                <BlockList
                    blocks={props.section.blocks}
                    context={props.context}
                />
            }
        >
            {(parts) => (
                <>
                    <h2 class="insight-verdict">
                        <Title text={parts().title} clauses />
                        <BlockScope value={() => props.context}>
                            <For each={parts().cites}>
                                {(cites) => <CiteChip cite={cites} />}
                            </For>
                        </BlockScope>
                    </h2>
                    <BlockList blocks={parts().rest} context={props.context} />
                </>
            )}
        </Show>
    );
}

function Section(props: {
    section: InsightSection;
    context: BlockContext;
    /** 整节都是大段文字，先只露出开头几行 */
    wordy?: boolean;
}) {
    let root!: HTMLElement;
    // eslint-disable-next-line solid/reactivity -- 只决定刚打开时的样子
    const [open, setOpen] = createSignal(holds(props.section, props.context));
    const folded = () =>
        props.wordy &&
        !open() &&
        !untitled(props.section) &&
        proseOf(props.section).reduce((n, { text }) => n + text.length, 0) >
            GLANCE;
    return (
        <section
            ref={(el) => (root = el)}
            class={`insight-section insight-${props.section.name}`}
            classList={{ "insight-folded": folded() }}
            data-part={props.section.name}
            aria-label={nameOf(props.section)}
            tabindex="-1"
            onFocusIn={(e) => {
                // 用键盘走到收起来的出处上时，它得露出来
                if (e.target.matches(".blocks :focus-visible")) setOpen(true);
            }}
        >
            <Show when={!untitled(props.section)}>
                <h2>{nameOf(props.section)}</h2>
            </Show>
            <Show
                when={props.section.name === "claim"}
                fallback={
                    <BlockList
                        blocks={props.section.blocks}
                        context={props.context}
                    />
                }
            >
                <Verdict section={props.section} context={props.context} />
            </Show>
            <Show when={folded()}>
                <button
                    type="button"
                    class="ui-link insight-unfold"
                    aria-expanded="false"
                    aria-label={s.unfoldPart(nameOf(props.section))}
                    onClick={() => {
                        setOpen(true);
                        root.focus({ preventScroll: true });
                    }}
                >
                    {s.unfold}
                </button>
            </Show>
        </section>
    );
}

/** 正在写：眼下这一步、用了多久、停下的办法 */
function Progress(props: {
    reading: Reading;
    shown: InsightReading;
    ahead: number;
}) {
    const seconds = createElapsed(() => props.shown.started_at);
    const step = () =>
        props.reading.error() ? s.offline : stepOf(props.shown, props.ahead);
    /** 动笔前唯一在变的真实进展 */
    const thought = () =>
        props.shown.stage === "reading"
            ? Math.floor(props.shown.thought / ROUGH) * ROUGH
            : 0;
    return (
        <div class="insight-progress">
            <Show when={!props.shown.sections.length}>
                <div class="insight-ghost" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                </div>
            </Show>
            <p>
                <i class="insight-pulse" aria-hidden="true" />
                <span role="status">{step()}</span>
                <Show when={seconds() >= LONG_WAIT}>
                    <span class="insight-elapsed" aria-hidden="true">
                        {[
                            s.elapsed(seconds()),
                            thought() && s.thought(thought()),
                        ]
                            .filter(Boolean)
                            .join(" · ")}
                    </span>
                </Show>
                <button
                    type="button"
                    class="ui-link"
                    onClick={() => void props.reading.stop()}
                >
                    {s.stop}
                </button>
            </p>
            <Show when={!props.shown.sections.length}>
                <p class="insight-aside">{s.leave}</p>
            </Show>
        </div>
    );
}

/** 停下或没写成：已写好的留着，可以接着写 */
function Halted(props: { reading: Reading; shown: InsightReading }) {
    return (
        <Show
            when={props.shown.sections.length}
            fallback={
                <Empty title={s.failedTitle} text={props.shown.error}>
                    <button
                        type="button"
                        class="ui-pill solid lg"
                        onClick={() => void props.reading.write()}
                    >
                        {s.retry}
                    </button>
                </Empty>
            }
        >
            <div class="insight-halted">
                <p role="status">{props.shown.error || s.stopped}</p>
                <button
                    type="button"
                    class="ui-pill"
                    onClick={() => void props.reading.write()}
                >
                    {s.resume}
                </button>
                <button
                    type="button"
                    class="ui-link"
                    onClick={() => void props.reading.rewrite()}
                >
                    {s.rewrite}
                </button>
            </div>
        </Show>
    );
}

/** 文末的小字：谁写的、依据多少页、去掉了几处 */
function Colophon(props: { reading: Reading; shown: InsightReading }) {
    return (
        <footer class="insight-aside">
            <Show when={props.shown.finished_at}>
                {(at) => (
                    <p>
                        {s.written(
                            agentName(props.shown.agent),
                            props.shown.pages,
                            dayOf(at()),
                        )}
                    </p>
                )}
            </Show>
            <Show when={props.shown.dropped}>
                <p>{s.dropped(props.shown.dropped)}</p>
            </Show>
            <Show when={props.shown.unread.length}>
                <p>{s.unread(props.shown.unread.join("、"))}</p>
            </Show>
        </footer>
    );
}

export function Invitation(props: { reading: Reading }) {
    return (
        <Empty title={s.emptyTitle} text={s.emptyText(chosenAgent())}>
            <button
                type="button"
                class="ui-pill solid lg"
                onClick={() => void props.reading.write()}
            >
                {s.start}
            </button>
        </Empty>
    );
}

export default function Article(props: {
    reading: Reading;
    shown: InsightReading;
    view: View;
    context: BlockContext;
}) {
    return (
        <article
            class="insight-article"
            data-live={isLive(props.shown) || undefined}
            data-early={props.shown.legacy || undefined}
        >
            <Show when={props.view.failed}>
                <p class="insight-aside" role="status">
                    {s.rewriteFailed(props.view.failed)}{" "}
                    <button
                        type="button"
                        class="ui-link"
                        onClick={() => void props.reading.rewrite()}
                    >
                        {s.retry}
                    </button>
                </p>
            </Show>
            <Show when={props.shown.legacy && !props.view.failed}>
                <p class="insight-aside">
                    {s.legacy}{" "}
                    <button
                        type="button"
                        class="ui-link"
                        onClick={() => void props.reading.rewrite()}
                    >
                        {s.renew}
                    </button>
                </p>
            </Show>
            <Show when={props.shown.abstract_only}>
                <p class="insight-aside">{s.abstractOnly}</p>
            </Show>
            <For each={props.shown.sections}>
                {(section) => (
                    <Section
                        section={section}
                        context={props.context}
                        wordy={props.shown.legacy}
                    />
                )}
            </For>
            <Switch
                fallback={
                    <Halted reading={props.reading} shown={props.shown} />
                }
            >
                <Match when={isLive(props.shown)}>
                    <Progress
                        reading={props.reading}
                        shown={props.shown}
                        ahead={props.view.ahead}
                    />
                </Match>
                <Match when={props.shown.status === "done"}>
                    <Colophon reading={props.reading} shown={props.shown} />
                </Match>
            </Switch>
        </article>
    );
}
