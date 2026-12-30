// 还没有论文可读时，工具栏下面放什么：打不开、没译成、只有文件可以下载，或者还在取。

import { For, Match, Show, Switch } from "solid-js";
import { troubleOf } from "../../library/progress";
import { Empty } from "../../ui/controls";
import type { ReaderStore } from "../state/readerStore";
import { bibNote } from "./bibNote";
import Remedy from "./Remedy";
import { s } from "./strings";
import "./panels.css";

function Files(props: { store: ReaderStore; primary?: boolean }) {
    return (
        <For each={props.store.downloads()}>
            {(file, at) => (
                <a
                    class={props.primary && !at() ? "btn-primary" : "btn-ghost"}
                    href={file.url}
                    download=""
                    onClick={() => bibNote(props.store, file)}
                >
                    {file.label}
                </a>
            )}
        </For>
    );
}

export default function Blank(props: { store: ReaderStore }) {
    const trouble = () => {
        const task = props.store.task();
        return task && props.store.resultStatus() ? troubleOf(task) : undefined;
    };
    return (
        <main class="rd-blank">
            <Switch
                fallback={
                    <span
                        class="spinner"
                        role="status"
                        aria-label={s.loading}
                    />
                }
            >
                <Match when={props.store.fatal()}>
                    {(reason) => (
                        <Empty title={s.cantOpen} text={reason()}>
                            <button
                                type="button"
                                class="btn-primary"
                                onClick={() => props.store.reload()}
                            >
                                {s.reload}
                            </button>
                        </Empty>
                    )}
                </Match>
                <Match when={trouble()}>
                    {(why) => (
                        <Empty title={why().short} text={why().text}>
                            <Remedy store={props.store} class="btn-primary" />
                            <Files store={props.store} />
                        </Empty>
                    )}
                </Match>
                <Match when={/^(files|empty)$/.test(props.store.view())}>
                    <Show
                        when={props.store.downloads().length}
                        fallback={<Empty title={s.nothing} />}
                    >
                        <Empty title={s.filesTitle} text={s.filesText}>
                            <Files store={props.store} primary />
                        </Empty>
                    </Show>
                </Match>
            </Switch>
        </main>
    );
}
