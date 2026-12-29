// 一次翻译做到哪里：正在做什么、百分之几、还要多久。翻译页和论文库的简介共用。
// 颜色取 --run，没给时是强调色。

import { Show } from "solid-js";
import type { TaskSnapshot } from "../api/client";
import { percentOf, remainingOf, stepOf } from "./progress";
import "./runProgress.css";

export default function RunProgress(props: {
    task: TaskSnapshot;
    /** 哪一篇的进度，读屏用 */
    label: string;
}) {
    const percent = () => percentOf(props.task);
    /** 排队时没有进度可报 */
    const started = () => props.task.status !== "queued";
    return (
        <div
            class="run-progress"
            role="progressbar"
            aria-label={props.label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={started() ? percent() : undefined}
            aria-valuetext={stepOf(props.task)}
        >
            <p>
                <span>{stepOf(props.task)}</span>
                <Show when={started()}>
                    <b>{percent()}%</b>
                </Show>
            </p>
            <span class="run-progress-bar">
                <i style={{ transform: `scaleX(${percent() / 100})` }} />
            </span>
            <small>{remainingOf(props.task)}</small>
        </div>
    );
}
