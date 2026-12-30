// 台上的这一次翻译：正在译、译好了，或没有译成。

import { Match, Show, Switch, type JSX } from "solid-js";
import type { TaskSnapshot } from "../api/client";
import { openPaper } from "../explore/papers";
import { cardOf } from "../library/card";
import { paperLabel } from "../library";
import { entryOf } from "../library/entries";
import { showDownloads } from "../library/files";
import { troubleOf } from "../library/progress";
import RunProgress from "../library/RunProgress";
import { remedyOf, stop } from "../library/runs";
import { paperOf } from "../library/shelf";
import { s as lib } from "../library/strings";
import { taskStore } from "../stores/tasks";
import { isDocKind } from "../taskFiles";
import Title from "../ui/Title";
import { faceOf, leave, phase, show, stage } from "./stage";
import type { ProofView } from "./proof";
import { s } from "./strings";

function Name(props: { title: string; original: string }) {
    return (
        <>
            <h2 class="home-paper">
                <Title text={props.title} />
            </h2>
            <Show when={props.original && props.original !== props.title}>
                <p class="home-by" lang="en">
                    {props.original}
                </p>
            </Show>
        </>
    );
}

const Another = () => (
    <button type="button" class="ui-pill lg" onClick={leave}>
        {s.another}
    </button>
);

/** 译了多久；服务没有说就不写 */
function tookOf(task: TaskSnapshot): string {
    const seconds = taskStore.live(task.task_id)?.done?.stats?.seconds;
    return typeof seconds === "number" ? s.took(Math.round(seconds / 60)) : "";
}

function Done(props: { task: TaskSnapshot; name: JSX.Element }) {
    let button!: HTMLButtonElement;
    const doc = () => isDocKind(props.task.kind);
    const trouble = () => troubleOf(props.task);
    return (
        <>
            <p class="home-facts">
                {[trouble() ? s.partly : s.done, tookOf(props.task)]
                    .filter(Boolean)
                    .join(lib.of)}
            </p>
            {props.name}
            <div class="home-note">
                <Show when={trouble()}>
                    {(at) => <Trouble task={props.task} text={at().text} />}
                </Show>
            </div>
            <div class="home-actions">
                <button
                    ref={(el) => (button = el)}
                    type="button"
                    class="ui-pill solid lg"
                    data-first
                    onClick={() => {
                        const { task } = props;
                        if (doc()) return void showDownloads(task, button);
                        openPaper(cardOf(entryOf(task, paperOf(task.task_id))));
                        // 去读了，下次回来时台面是空的
                        leave();
                    }}
                >
                    {doc() ? s.download : s.open}
                </button>
                <Another />
            </div>
        </>
    );
}

/** 原因与最该做的那件事 */
function Trouble(props: { task: TaskSnapshot; text: string }) {
    return (
        <p>
            {props.text}{" "}
            <Show when={remedyOf(props.task, show)}>
                {(remedy) => (
                    <button
                        type="button"
                        class="ui-link"
                        onClick={(e) => remedy().run(e.currentTarget)}
                    >
                        {remedy().label}
                    </button>
                )}
            </Show>
        </p>
    );
}

export default function Running(props: { view: ProofView }) {
    const task = () => taskStore.task(stage.task);
    /** 刚提交时服务还不知道题目，用认出来的那个；译好题目后换成译名 */
    const original = () => {
        const row = task();
        return row?.title || faceOf(stage.task)?.title || "";
    };
    const title = () => {
        const row = task();
        const known =
            props.view.proof()?.title ||
            (row && paperOf(row.task_id)?.title_zh) ||
            original();
        if (known || !row) return known;
        return row.arxiv_id ? s.arxiv(row.arxiv_id) : paperLabel(row);
    };
    const Heading = () => <Name title={title()} original={original()} />;
    return (
        <Switch
            fallback={
                <>
                    <p class="home-facts">
                        {task()?.status === "queued" ? s.waiting : s.running}
                    </p>
                    <Heading />
                    <Show when={task()} fallback={<div class="home-note" />}>
                        {(row) => <RunProgress task={row()} label={title()} />}
                    </Show>
                    <div class="home-actions">
                        <Another />
                        <Show when={task()}>
                            {(row) => (
                                <button
                                    type="button"
                                    class="ui-link"
                                    onClick={() => void stop([row()])}
                                >
                                    {s.stop}
                                </button>
                            )}
                        </Show>
                    </div>
                </>
            }
        >
            <Match when={phase() === "done" && task()}>
                {(row) => <Done task={row()} name={<Heading />} />}
            </Match>
            <Match when={phase() === "trouble" && task()}>
                {(row) => (
                    <>
                        <p class="home-facts">{troubleOf(row())?.short}</p>
                        <Heading />
                        <div class="home-note">
                            <p>{troubleOf(row())?.text}</p>
                        </div>
                        <div class="home-actions">
                            <Show when={remedyOf(row(), show)}>
                                {(remedy) => (
                                    <button
                                        type="button"
                                        class="ui-pill solid lg"
                                        data-first
                                        onClick={(e) =>
                                            remedy().run(e.currentTarget)
                                        }
                                    >
                                        {remedy().label}
                                    </button>
                                )}
                            </Show>
                            <Another />
                        </div>
                    </>
                )}
            </Match>
        </Switch>
    );
}
