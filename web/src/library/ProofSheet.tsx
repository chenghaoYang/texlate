// ProofSheet —— 翻译中的封面：一张校样，译好一行就印上一行。印到哪里取自任务的
// 真实进度；还不知道总量的步骤只有一道扫过去的光，不假装有进展。

import { For, Show } from "solid-js";
import type { TaskSnapshot } from "../api/client";
import { percentOf, remainingOf, stepOf } from "./progress";

/** 每行占版心的比例，段末短一些 */
const LINES = [
    1, 0.97, 1, 0.94, 0.62, 1, 0.98, 1, 0.71, 0.99, 1, 0.95, 1, 0.55,
];

export default function ProofSheet(props: {
    task: TaskSnapshot;
    title: string;
}) {
    const share = () => {
        const { done = 0, total = 0 } = props.task.counters ?? {};
        if (props.task.status === "compiling") return 1;
        return props.task.status === "translating" && total ? done / total : 0;
    };
    const waiting = () => props.task.status !== "queued" && !share();
    /** 第 index 行印了多少，0 到 1 */
    const inked = (index: number) =>
        Math.max(0, Math.min(1, share() * LINES.length - index));
    return (
        <span
            class="proof"
            role="progressbar"
            aria-label={props.title}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percentOf(props.task)}
            aria-valuetext={stepOf(props.task)}
            data-waiting={waiting() ? "" : undefined}
        >
            <b>{props.title}</b>
            <span class="proof-lines" aria-hidden="true">
                <For each={LINES}>
                    {(width, index) => (
                        <i style={{ width: `${width * 100}%` }}>
                            <i
                                style={{
                                    transform: `scaleX(${inked(index())})`,
                                }}
                            />
                        </i>
                    )}
                </For>
            </span>
            <span class="proof-step">
                {stepOf(props.task)}
                <Show when={remainingOf(props.task)}>
                    {(left) => <small>{left()}</small>}
                </Show>
            </span>
        </span>
    );
}
