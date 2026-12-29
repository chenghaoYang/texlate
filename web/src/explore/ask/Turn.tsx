// 一问一答，排成一篇文章：问题作标题，下面一行过程，内容逐块接着往下长。
// 宽处右边是引用的论文，窄处排在正文后面。

import { createMemo, createSignal, For, Show } from "solid-js";
import type { AskTurn } from "../../api/client";
import { BlockList, type BlockContext } from "../../blocks/BlockView";
import { BlockScope } from "../../blocks/context";
import { isLive } from "../../insight/reading";
import SwitchAssistant from "../../ui/SwitchAssistant";
import Title from "../../ui/Title";
import Process, { Growing } from "./Process";
import Question from "./Question";
import { isHalted } from "./session";
import Sources, { sourcesOf } from "./Sources";
import { s } from "./strings";
import { unused } from "./unused";

/** 问题超过这么多字，标题小一号；再长四倍的是一段话，只比正文大一点 */
const LONG = 42;
export const sizeOf = (question: string): "" | "long" | "wordy" =>
    question.length > LONG * 4 ? "wordy" : question.length > LONG ? "long" : "";

export default function Turn(props: {
    turn: AskTurn;
    context: BlockContext;
    /** 第一问的题目就是页面标题，不在这里重复 */
    untitled: boolean;
    /** 这次打开页面以后才问的；它的题目要能滚到窗口顶上 */
    fresh: boolean;
    /** 正在重答，眼前还是上一次的半份 */
    former: boolean;
    unfolded: boolean;
    offline: boolean;
    /** 只有最后一问可以重答、接着写、接着问 */
    onAsk?: (question: string) => void;
    onResume?: () => void;
}) {
    /** 正指着的论文：在正文里指着，还是在来源里指着 */
    const [inText, setInText] = createSignal<string>();
    const [inList, setInList] = createSignal<string>();
    const context = createMemo((): BlockContext => ({
        ...props.context,
        lit: inList(),
        onPoint: (cite) => setInText(cite?.paper),
    }));
    const sources = createMemo(() =>
        sourcesOf(props.turn.blocks, props.context),
    );
    const live = () => isLive(props.turn);
    /** 新的第一块一到就整篇换掉，不在旧的那块上改 */
    const edition = createMemo(
        (last: { former: boolean; n: number }) => ({
            former: props.former,
            n: last.n + Number(last.former && !props.former && live()),
        }),
        { former: false, n: 1 },
    );
    return (
        // 过程与来源里的页码标签也按这份上下文来
        <BlockScope value={context}>
            <article
                class="ask-turn"
                data-live={live() || undefined}
                data-fresh={props.fresh || undefined}
                data-former={props.former || undefined}
            >
                <Show when={!props.untitled}>
                    <h2 class={sizeOf(props.turn.question)}>
                        <Title text={props.turn.question} clauses />
                    </h2>
                </Show>
                <Process
                    turn={props.turn}
                    cited={sources().length}
                    open={props.unfolded}
                    former={props.former}
                    offline={props.offline}
                />
                <For each={unused(props.turn, props.context.papers)}>
                    {(line) => <p class="ask-aside">{line}</p>}
                </For>
                <div class="ask-answer">
                    <Show when={edition().n} keyed>
                        {(_) => (
                            <BlockList
                                blocks={props.turn.blocks}
                                context={context()}
                            />
                        )}
                    </Show>
                    <Show when={live() && !props.former}>
                        <Show
                            when={props.turn.blocks.length}
                            fallback={<Ghost />}
                        >
                            <Growing turn={props.turn} />
                        </Show>
                    </Show>
                    <Show when={isHalted(props.turn)}>
                        <Halted
                            turn={props.turn}
                            onAsk={props.onAsk}
                            onResume={props.onResume}
                        />
                    </Show>
                    <Show when={props.turn.dropped}>
                        <p class="ask-aside">{s.dropped(props.turn.dropped)}</p>
                    </Show>
                    <Show when={props.onAsk && props.turn.followups.length}>
                        <section class="ask-next">
                            <h2>{s.next}</h2>
                            <ul class="ask-questions">
                                <For each={props.turn.followups}>
                                    {(question) => (
                                        <Question
                                            text={question}
                                            onAsk={() =>
                                                props.onAsk?.(question)
                                            }
                                        />
                                    )}
                                </For>
                            </ul>
                        </section>
                    </Show>
                </div>
                <Show when={sources().length}>
                    <Sources
                        sources={sources()}
                        pointed={inText()}
                        onPoint={setInList}
                    />
                </Show>
            </article>
        </BlockScope>
    );
}

/** 停下或没答完的地方：说明原因，能接着写、换个助手写，也能从头重答 */
function Halted(props: {
    turn: AskTurn;
    onAsk?: (question: string) => void;
    onResume?: () => void;
}) {
    const begun = () => props.turn.steps.length || props.turn.blocks.length;
    const again = () => props.onAsk?.(props.turn.question);
    return (
        <div class="ask-halted" role="status">
            <p>{props.turn.error || s.halted}</p>
            <Show when={props.onAsk}>
                <div>
                    <Show when={begun()}>
                        <button
                            type="button"
                            class="ui-pill"
                            onClick={() => props.onResume?.()}
                        >
                            {s.resume}
                        </button>
                    </Show>
                    <SwitchAssistant
                        reason={props.turn.error}
                        agent={props.turn.agent}
                        onRetry={() => (begun() ? props.onResume?.() : again())}
                    />
                    <button
                        type="button"
                        class={begun() ? "ui-link" : "ui-pill"}
                        onClick={again}
                    >
                        {s.again}
                    </button>
                </div>
            </Show>
        </div>
    );
}

/** 内容还没来时先占住它的位置 */
export function Ghost() {
    return (
        <div class="ask-ghost" aria-hidden="true">
            <i />
            <i />
            <i />
        </div>
    );
}
