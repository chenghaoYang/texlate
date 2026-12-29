// ActiveTask —— 侧栏底部的翻译进度。没有任务时不占位置；数字来自任务本身。

import { createMemo, Show } from "solid-js";
import { isTerminal } from "../api/client";
import Link from "../components/Link";
import { t } from "../i18n";
import type { Route } from "../router";
import { taskStore } from "../stores/tasks";
import { sh } from "./strings";

const RADIUS = 7;
const ROUND = 2 * Math.PI * RADIUS;

function Ring(props: { percent: number }) {
    return (
        <svg
            class="shell-ring"
            viewBox="0 0 18 18"
            width="18"
            height="18"
            aria-hidden="true"
        >
            <circle cx="9" cy="9" r={RADIUS} />
            <circle
                cx="9"
                cy="9"
                r={RADIUS}
                stroke-dasharray={`${ROUND}`}
                stroke-dashoffset={ROUND * (1 - props.percent / 100)}
            />
        </svg>
    );
}

export default function ActiveTask() {
    const running = createMemo(() =>
        taskStore.state.tasks.filter((task) => !isTerminal(task.status)),
    );
    const one = () => {
        const list = running();
        return list.length === 1 ? list[0] : undefined;
    };
    const percent = () =>
        Math.round(
            running().reduce((sum, task) => sum + (task.progress ?? 0), 0) /
                Math.max(1, running().length),
        );
    const name = () => {
        const task = one();
        return task
            ? task.title || task.arxiv_id || task.source_name || task.task_id
            : sh.translating(running().length);
    };
    const spoken = () => {
        const task = one();
        const stage = task ? (t.status[task.status] ?? task.status) : "";
        return task
            ? sh.translatingOne(name(), stage, percent())
            : `${name()}, ${percent()}%`;
    };
    const target = (): Route => {
        const task = one();
        return task
            ? { page: "reader", taskId: task.task_id }
            : { page: "tasks" };
    };
    return (
        <Show when={running().length}>
            <Link
                class="shell-row shell-active"
                to={target()}
                title={spoken()}
                aria-label={spoken()}
            >
                <Ring percent={percent()} />
                <span>{name()}</span>
                <small>{percent()}%</small>
            </Link>
        </Show>
    );
}
