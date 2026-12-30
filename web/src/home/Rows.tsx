// 台下的两份清单：别的还在翻译的，和没有译成的。点一行把它请到台上。

import { For, Show, type JSX } from "solid-js";
import { isTerminal, type TaskSnapshot } from "../api/client";
import Icon from "../components/Icon";
import { cardOf } from "../library/card";
import { entryOf, titleOf, type Entry } from "../library/entries";
import { troubleOf } from "../library/progress";
import RunProgress from "../library/RunProgress";
import { remedyOf, stop } from "../library/runs";
import { paperOf } from "../library/shelf";
import { s as lib } from "../library/strings";
import { discard, inLibrary } from "../library/trash";
import { ago } from "../library/when";
import PaperFace from "../paper/PaperFace";
import { taskStore } from "../stores/tasks";
import Title from "../ui/Title";
import { show, stage } from "./stage";
import { s } from "./strings";

/** 没译成的只留最近几篇，更早的在论文库里 */
const RECENT = 7 * 24 * 3600;
const MOST = 3;

const others = (): TaskSnapshot[] =>
    inLibrary().filter((task) => task.task_id !== stage.task);
const entryFor = (task: TaskSnapshot): Entry =>
    entryOf(task, paperOf(task.task_id));

function Row(props: {
    task: TaskSnapshot;
    icon: "stop" | "trash";
    act: string;
    onAct(): void;
    children: JSX.Element;
}) {
    const entry = () => entryFor(props.task);
    return (
        <li class="home-row">
            <PaperFace paper={cardOf(entry())} />
            <button
                type="button"
                class="home-row-open"
                onClick={() => show(props.task.task_id)}
            >
                <Title text={titleOf(entry())} />
            </button>
            <div class="home-row-state">{props.children}</div>
            <button
                type="button"
                class="ui-icon"
                aria-label={[props.act, titleOf(entry())].join(lib.of)}
                title={props.act}
                onClick={() => props.onAct()}
            >
                <Icon name={props.icon} size={15} />
            </button>
        </li>
    );
}

/** 按编号列出，进度变化时只更新那几个数字，不重画整行 */
function List(props: {
    title: string;
    tasks: TaskSnapshot[];
    children: (task: () => TaskSnapshot) => JSX.Element;
}) {
    return (
        <Show when={props.tasks.length}>
            <section class="home-rows">
                <h2>{props.title}</h2>
                <ul>
                    <For each={props.tasks.map((task) => task.task_id)}>
                        {(id) => (
                            <Show when={taskStore.task(id)}>
                                {(task) => props.children(task)}
                            </Show>
                        )}
                    </For>
                </ul>
            </section>
        </Show>
    );
}

export default function Rows() {
    const active = () => others().filter((task) => !isTerminal(task.status));
    const failed = () =>
        others()
            .filter(
                (task) =>
                    troubleOf(task) &&
                    !task.published_rev &&
                    task.updated_at > Date.now() / 1000 - RECENT,
            )
            .sort((a, b) => b.updated_at - a.updated_at)
            .slice(0, MOST);
    return (
        <>
            <List title={s.others} tasks={active()}>
                {(task) => (
                    <Row
                        task={task()}
                        icon="stop"
                        act={s.stop}
                        onAct={() => void stop([task()])}
                    >
                        <RunProgress task={task()} label={s.running} />
                    </Row>
                )}
            </List>
            <List title={s.failed} tasks={failed()}>
                {(task) => (
                    <Row
                        task={task()}
                        icon="trash"
                        act={s.discard}
                        onAct={() =>
                            void discard([task()], 1, titleOf(entryFor(task())))
                        }
                    >
                        <p>
                            {troubleOf(task())?.text}{" "}
                            <small>{ago(task().updated_at)}</small>
                        </p>
                        <Show when={remedyOf(task(), show)}>
                            {(remedy) => (
                                <button
                                    type="button"
                                    class="ui-pill"
                                    onClick={(e) =>
                                        remedy().run(e.currentTarget)
                                    }
                                >
                                    {remedy().label}
                                </button>
                            )}
                        </Show>
                    </Row>
                )}
            </List>
        </>
    );
}
