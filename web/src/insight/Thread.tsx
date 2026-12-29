// 追问与回答接在正文后面，像一篇文章的续篇；最后是几个可以接着问的问题。

import { createMemo, For, Index, Show } from "solid-js";
import type { AskTurn } from "../api/client";
import { BlockList, type BlockContext } from "../blocks/BlockView";
import Icon from "../components/Icon";
import SwitchAssistant from "../ui/SwitchAssistant";
import Title from "../ui/Title";
import { isLive, type Reading, type View } from "./reading";
import Step from "./Step";
import { s } from "./strings";

function Turn(props: {
    turn: AskTurn;
    context: BlockContext;
    offline: boolean;
    /** 只有最后一问可以重问 */
    onAgain?: () => void;
}) {
    const step = () => {
        if (props.offline) return s.offline;
        if (props.turn.status === "queued") return s.queued;
        return props.turn.blocks.length ? s.answeringOn : s.answering;
    };
    const again = () => (
        <Show when={props.onAgain}>
            {(run) => (
                <button type="button" class="ui-link" onClick={() => run()()}>
                    {s.askAgain}
                </button>
            )}
        </Show>
    );
    return (
        <article
            class="insight-turn"
            data-live={isLive(props.turn) || undefined}
        >
            <h3>
                <Title text={props.turn.question} />
            </h3>
            <BlockList blocks={props.turn.blocks} context={props.context} />
            <Show when={isLive(props.turn)}>
                <Step text={step()} since={props.turn.started_at} />
            </Show>
            <Show when={props.turn.status === "error"}>
                <div class="insight-aside">
                    <span role="status">{props.turn.error}</span> {again()}{" "}
                    <Show when={props.onAgain}>
                        {(run) => (
                            <SwitchAssistant
                                reason={props.turn.error}
                                agent={props.turn.agent}
                                onRetry={() => run()()}
                            />
                        )}
                    </Show>
                </div>
            </Show>
            <Show when={props.turn.status === "stopped"}>
                <p class="insight-aside" role="status">
                    {s.answerStopped} {again()}
                </p>
            </Show>
            <Show when={props.turn.dropped}>
                <p class="insight-aside">{s.dropped(props.turn.dropped)}</p>
            </Show>
        </article>
    );
}

export default function Thread(props: {
    reading: Reading;
    view: View;
    context: BlockContext;
    onAsk(question: string): void;
}) {
    const last = () => props.view.thread.at(-1);
    /** 最近一次回答给的问题优先；问过的不再出现 */
    const next = createMemo(() => {
        if (isLive(last()) || isLive(props.view.shown)) return [];
        const asked = new Set(props.view.thread.map((turn) => turn.question));
        const latest = last()?.followups.length
            ? last()!.followups
            : (props.view.shown?.followups ?? []);
        return latest.filter((question) => !asked.has(question));
    });
    return (
        <>
            <Show when={props.view.thread.length}>
                <section
                    class="insight-section insight-thread"
                    data-part="thread"
                    aria-label={s.thread}
                    tabindex="-1"
                >
                    <h2>{s.thread}</h2>
                    {/* 只会接着添，或换掉最后一轮：按位置更新，正在写的那一轮不重建 */}
                    <Index each={props.view.thread}>
                        {(turn) => (
                            <Turn
                                turn={turn()}
                                context={props.context}
                                offline={!!props.reading.error()}
                                onAgain={
                                    turn() === last()
                                        ? () => props.onAsk(turn().question)
                                        : undefined
                                }
                            />
                        )}
                    </Index>
                </section>
            </Show>
            <Show when={next().length}>
                <section class="insight-section insight-next">
                    <h2>{s.next}</h2>
                    <ul>
                        <For each={next()}>
                            {(question) => (
                                <li>
                                    <button
                                        type="button"
                                        onClick={() => props.onAsk(question)}
                                    >
                                        <Title text={question} />
                                        <Icon name="arrowUp" size={13} />
                                    </button>
                                </li>
                            )}
                        </For>
                    </ul>
                </section>
            </Show>
        </>
    );
}
