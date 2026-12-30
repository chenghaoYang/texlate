// 一篇精读的正文，按一篇短文来排：结论用大字，关键数字紧跟其后，其余各节有小标题。
// 写作途中写好一段显示一段，已显示的不再挪动。

import type { Token } from "marked";
import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js";
import type { InsightReading, InsightSection } from "../api/client";
import { BlockList, type BlockContext } from "../blocks/BlockView";
import CiteChip from "../blocks/Cite";
import { BlockScope } from "../blocks/context";
import { decode, parseInline } from "../blocks/prose";
import { resolve } from "../blocks/Rich";
import { currentLang } from "../i18n";
import { assistantName, currentAssistant } from "../stores/assistants";
import { Empty } from "../ui/controls";
import SwitchAssistant from "../ui/SwitchAssistant";
import Title from "../ui/Title";
import {
    createElapsed,
    isLive,
    nameOf,
    stepOf,
    type Reading,
    type View,
} from "./reading";
import Step from "./Step";
import { s } from "./strings";
import Trouble from "./Trouble";

/** 想了多少词元只说个大概，免得数字一直跳 */
const ROUGH = 100;
/** 等到平时的这么多倍还没有第一段，就说明比平时久 */
const LATE = 1.5;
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

/** 一行里的字，不含角标；夹着公式或代码时排不成标题，返回空 */
function wordsOf(tokens: readonly Token[]): string | undefined {
    const parts = tokens
        .filter(({ type }) => type !== "cite")
        .map((token) =>
            token.type === "strong"
                ? wordsOf(token.tokens ?? [])
                : token.type === "text" || token.type === "escape"
                  ? decode(token.text)
                  : undefined,
        );
    return parts.includes(undefined) ? undefined : parts.join("");
}

/** 结论的第一段按标题来排：大字，放不下时先在分句处换行。其余几段照正文排 */
function Verdict(props: { section: InsightSection; context: BlockContext }) {
    const parts = createMemo(() => {
        const [first, ...others] = props.section.blocks;
        if (first?.type !== "prose") return undefined;
        const [line, ...rest] = first.text.split(/\n\s*\n/);
        const tokens = parseInline(line);
        // 只有一句时，末尾的句号和标题放在一起显得多余
        const title = wordsOf(tokens)?.replace(/^([^。]+)。$/, "$1");
        if (!title) return undefined;
        const text = rest.join("\n\n");
        return {
            title,
            pages: [...resolve(tokens, first.cites).values()].flat(),
            rest: text ? [{ ...first, text }, ...others] : others,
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
                        <BlockScope value={() => props.context}>
                            <Title text={parts().title} clauses>
                                <For each={parts().pages}>
                                    {({ cites }) => <CiteChip cite={cites} />}
                                </For>
                            </Title>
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
    view: View;
}) {
    const queued = () => props.shown.status === "queued";
    const seconds = createElapsed(() => props.shown.started_at);
    const step = () =>
        props.reading.error()
            ? s.offline
            : stepOf(props.shown, props.view.ahead);
    /** 动笔前唯一在变的真实进展 */
    const thought = () => {
        const tokens = Math.floor(props.shown.thought / ROUGH) * ROUGH;
        return props.shown.stage === "reading" && tokens
            ? s.thought(tokens)
            : undefined;
    };
    /** 第一段大约什么时候出现；没有用这个助手写过就不猜 */
    const usual = () => {
        const { pace } = props.view;
        if (queued()) return "";
        if (!pace) return s.gradual;
        return seconds() > pace.first * LATE ? s.late : s.usual(pace);
    };
    return (
        <div class="insight-progress">
            <Show when={!props.shown.sections.length}>
                <div class="insight-ghost" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                </div>
            </Show>
            <Step
                text={step()}
                since={queued() ? undefined : props.shown.started_at}
                more={thought()}
            >
                <button
                    type="button"
                    class="ui-link"
                    onClick={() => void props.reading.stop()}
                >
                    {s.stop}
                </button>
            </Step>
            <Show when={!props.shown.sections.length}>
                <p class="insight-aside">{s.leave(usual())}</p>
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
                    <SwitchAssistant
                        reason={props.shown.error}
                        agent={props.shown.agent}
                        onRetry={() => props.reading.write()}
                        large
                    />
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
                <SwitchAssistant
                    reason={props.shown.error}
                    agent={props.shown.agent}
                    onRetry={() => props.reading.write()}
                />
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

/** 文末的小字：谁写的、依据多少页、去掉了几处；不满意就从这里重写，或换成留着的那份 */
function Colophon(props: {
    reading: Reading;
    shown: InsightReading;
    view: View;
}) {
    return (
        <footer class="insight-aside">
            <Show when={props.shown.finished_at}>
                {(at) => (
                    <p>
                        {s.written(
                            assistantName(props.shown.agent),
                            props.shown.pages,
                            dayOf(at()),
                        )}
                        <Show
                            when={
                                !props.shown.legacy &&
                                props.view.source === "ready"
                            }
                        >
                            {" "}
                            <button
                                type="button"
                                class="ui-link"
                                onClick={() => void props.reading.rewrite()}
                            >
                                {s.rewrite}
                            </button>
                        </Show>
                    </p>
                )}
            </Show>
            <Show when={props.shown.dropped}>
                <p>{s.dropped(props.shown.dropped)}</p>
            </Show>
            <Show when={props.shown.unread.length}>
                <p>{s.unread(props.shown.unread)}</p>
            </Show>
            <Show when={props.view.previous}>
                {(kept) => (
                    <p>
                        {kept().finished_at
                            ? s.kept(
                                  assistantName(kept().agent),
                                  dayOf(kept().finished_at!),
                              )
                            : s.keptEarly}{" "}
                        <button
                            type="button"
                            class="ui-link"
                            onClick={() => void props.reading.swap()}
                        >
                            {s.swap}
                        </button>
                    </p>
                )}
            </Show>
        </footer>
    );
}

/** 还没写过：说清由谁写、写成什么样、要多久，点了才开始；写不了的说明原因 */
export function Invitation(props: { reading: Reading; view: View }) {
    const unready = () =>
        props.view.source === "ready"
            ? undefined
            : s.unready[props.view.source];
    return (
        <Show
            when={unready()}
            fallback={
                <Empty
                    title={s.emptyTitle}
                    text={s.emptyText(
                        assistantName(currentAssistant()),
                        props.view.pace,
                    )}
                >
                    <button
                        type="button"
                        class="ui-pill solid lg"
                        onClick={() => void props.reading.write()}
                    >
                        {s.start}
                    </button>
                </Empty>
            }
        >
            {(why) => <Empty title={why().title} text={why().text} />}
        </Show>
    );
}

export default function Article(props: {
    reading: Reading;
    shown: InsightReading;
    view: View;
    context: BlockContext;
}) {
    /** 写过新版、又换回早期文字版的，新版还在，换上就好，不必再写一遍 */
    const renew = () =>
        props.view.previous && !props.view.previous.legacy
            ? props.reading.swap()
            : props.reading.rewrite();
    return (
        <article
            class="insight-article"
            data-live={isLive(props.shown) || undefined}
            data-early={props.shown.legacy || undefined}
        >
            <Show when={props.view.failed}>
                {(failed) => (
                    <Trouble
                        text={s.rewriteFailed(failed().error)}
                        of={failed()}
                        again={
                            failed().sections.length
                                ? { label: s.resume, run: props.reading.write }
                                : { label: s.retry, run: props.reading.rewrite }
                        }
                        onDismiss={() => void props.reading.stop()}
                    />
                )}
            </Show>
            <Show when={props.shown.legacy && !props.view.failed}>
                <p class="insight-aside">
                    {s.legacy}{" "}
                    <button
                        type="button"
                        class="ui-link"
                        onClick={() => void renew()}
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
                        view={props.view}
                    />
                </Match>
                <Match when={props.shown.status === "done"}>
                    <Colophon
                        reading={props.reading}
                        shown={props.shown}
                        view={props.view}
                    />
                </Match>
            </Switch>
        </article>
    );
}
