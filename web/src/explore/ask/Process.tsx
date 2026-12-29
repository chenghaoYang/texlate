// 问题下面安静的一行：正在做的那一步和已用时间，点开看全部步骤，读过的论文再点开看从里面
// 摘了哪些话。答完后换成用了多久、引用了几篇；展开着的不会自己收起，免得下面的正文跳动。

import { createSignal, For, Show } from "solid-js";
import type { AskStep, AskTurn } from "../../api/client";
import CiteChip from "../../blocks/Cite";
import { Inline } from "../../blocks/Rich";
import Icon from "../../components/Icon";
import { createElapsed, isLive } from "../../insight/reading";
import { s } from "./strings";

/** 眼下这一步，说的都是真实发生的事。几篇同时在读时，说最后开始的那篇 */
const stepOf = ({ steps }: AskTurn): AskStep | undefined =>
    steps.findLast((step) => step.state === "running") ?? steps.at(-1);

/** 一共用了多久，以服务记下的时刻为准 */
const spent = ({ started_at, finished_at }: AskTurn): string =>
    s.clock(Math.max(0, Math.round((finished_at ?? started_at) - started_at)));

function Clock(props: { since: number }) {
    const seconds = createElapsed(() => props.since);
    return <time aria-hidden="true">{s.clock(seconds())}</time>;
}

export function Pulse() {
    return <i class="ask-pulse" aria-hidden="true" />;
}

/** 正文后面、下一块将要出现的地方 */
export function Growing(props: { turn: AskTurn }) {
    return (
        <p class="ask-growing">
            <Pulse />
            <Clock since={props.turn.started_at} />
        </p>
    );
}

/** 一步。有摘出来的话就能点开，每句后面是它在原文的哪里，停一会儿看原句 */
function Step(props: { step: AskStep }) {
    const [open, setOpen] = createSignal(false);
    const words = () => (
        <>
            <span>{props.step.label}</span>
            <Show when={props.step.detail}>
                <small>{props.step.detail}</small>
            </Show>
        </>
    );
    return (
        <li data-state={props.step.state}>
            <Show when={props.step.quotes.length} fallback={words()}>
                <button
                    type="button"
                    class="ask-fold"
                    aria-expanded={open()}
                    onClick={() => setOpen((on) => !on)}
                >
                    {words()}
                    <Icon name="chevronRight" size={11} />
                </button>
                <Show when={open()}>
                    <ul>
                        <For each={props.step.quotes}>
                            {({ says, at, cite }) => (
                                <li>
                                    <Inline text={says} />{" "}
                                    <span class="ask-at">
                                        {/* 摘要没有页码，标签上写的就是“摘要” */}
                                        {cite.page ? at : ""}
                                        <CiteChip
                                            cite={cite}
                                            says={says}
                                            named={false}
                                        />
                                    </span>
                                </li>
                            )}
                        </For>
                    </ul>
                </Show>
            </Show>
        </li>
    );
}

export default function Process(props: {
    turn: AskTurn;
    /** 引用了几篇论文 */
    cited: number;
    /** 一开始就把步骤摊开，给头几次用的人看 */
    open: boolean;
    /** 下面还是上一次的内容 */
    former: boolean;
    offline: boolean;
}) {
    // eslint-disable-next-line solid/reactivity -- 只决定最初的样子
    const [open, setOpen] = createSignal(props.open);
    /** 新的内容还没来。来了以后，用时跟到正文末尾去显示 */
    const waiting = () =>
        isLive(props.turn) && (props.former || !props.turn.blocks.length);
    const step = () =>
        props.turn.status === "running" && !props.offline
            ? stepOf(props.turn)
            : undefined;
    const line = () => {
        switch (props.turn.status) {
            case "queued":
            case "running":
                return props.offline
                    ? s.offline
                    : props.turn.status === "queued"
                      ? s.queued
                      : (step()?.label ?? s.sending);
            case "stopped":
                return s.stopped(spent(props.turn));
            case "error":
                return s.failed;
            default:
                return s.took(spent(props.turn), props.cited);
        }
    };
    return (
        <div class="ask-process">
            <span class="sr-only" role="status">
                {line()}
            </span>
            <button
                type="button"
                class="ask-fold"
                aria-expanded={open()}
                aria-label={s.process(line())}
                disabled={!props.turn.steps.length}
                onClick={() => setOpen((on) => !on)}
            >
                <Show when={waiting()}>
                    <Pulse />
                </Show>
                <span>{line()}</span>
                <Show when={step()?.detail}>
                    <small>{step()?.detail}</small>
                </Show>
                <Show when={waiting() && props.turn.status !== "queued"}>
                    <Clock since={props.turn.started_at} />
                </Show>
                <Show when={props.turn.steps.length}>
                    <Icon name="chevronRight" size={11} />
                </Show>
            </button>
            <Show when={open() && props.turn.steps.length}>
                <ol>
                    <For each={props.turn.steps}>
                        {(step) => <Step step={step} />}
                    </For>
                </ol>
            </Show>
        </div>
    );
}
