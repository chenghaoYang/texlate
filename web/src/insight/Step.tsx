// 正在做的那一步：说的是真实发生的事，等得久了显示用时。

import { Show, type JSX } from "solid-js";
import { createElapsed } from "./reading";
import { s } from "./strings";

/** 过了这么多秒才显示用时，短的等待不必提 */
const LONG_WAIT = 5;

export default function Step(props: {
    text: string;
    /** 从什么时候开始的，以秒计；还没轮到时不给 */
    since?: number;
    /** 接在用时后面的进展，如已经想了多少 */
    more?: string;
    /** 停下的办法 */
    children?: JSX.Element;
}) {
    const seconds = createElapsed(() => props.since ?? Infinity);
    return (
        <p class="insight-step">
            <i class="insight-pulse" aria-hidden="true" />
            <span role="status">{props.text}</span>
            <Show when={seconds() >= LONG_WAIT}>
                <span class="insight-elapsed" aria-hidden="true">
                    {[s.elapsed(seconds()), props.more]
                        .filter(Boolean)
                        .join(" · ")}
                </span>
            </Show>
            {props.children}
        </p>
    );
}
