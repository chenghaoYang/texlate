// 一篇精读的正文，按一篇短文来排：结论用大字，关键数字紧跟其后，其余各节有小标题。
// 写作途中写好一段显示一段，已显示的不再挪动。

import { For, Match, Show, Switch } from "solid-js";
import type { InsightReading, InsightSection } from "../api/client";
import { BlockList, type BlockContext } from "../blocks/BlockView";
import { currentLang } from "../i18n";
import { Empty } from "../ui/controls";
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
const LONG_WAIT = 10;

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

function Section(props: { section: InsightSection; context: BlockContext }) {
    return (
        <section
            class={`insight-section insight-${props.section.name}`}
            data-part={props.section.name}
            aria-label={nameOf(props.section)}
            tabindex="-1"
        >
            <Show when={!untitled(props.section)}>
                <h2>{nameOf(props.section)}</h2>
            </Show>
            <BlockList blocks={props.section.blocks} context={props.context} />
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
                        {s.elapsed(seconds())}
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
            <Show when={props.shown.legacy}>
                <p>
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
            <Show when={props.shown.abstract_only}>
                <p class="insight-aside">{s.abstractOnly}</p>
            </Show>
            <For each={props.shown.sections}>
                {(section) => (
                    <Section section={section} context={props.context} />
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
