// 打开精读的按钮：阅读器里开合右栏，别处从按钮的位置展开大面板。

import { createSignal, Show } from "solid-js";
import Icon from "../components/Icon";
import { navigate } from "../router";
import { settingsStore } from "../stores/settings";
import { columnOpen, setColumnOpen } from "./column";
import InsightPanel from "./InsightPanel";
import { s } from "./strings";

export default function InsightButton(props: {
    id: string;
    title: string;
    reader?: boolean;
    class?: string;
}) {
    const [open, setOpen] = createSignal(false);
    let button!: HTMLButtonElement;
    const label = () =>
        props.reader ? (columnOpen() ? s.closeColumn : s.openColumn) : s.name;
    return (
        <Show when={!settingsStore.serverMode()}>
            <button
                ref={(el) => (button = el)}
                type="button"
                class={props.class}
                aria-label={label()}
                title={label()}
                aria-pressed={props.reader ? columnOpen() : undefined}
                aria-haspopup={props.reader ? undefined : "dialog"}
                onClick={() =>
                    props.reader ? setColumnOpen((on) => !on) : setOpen(true)
                }
            >
                <Icon
                    name="sparkle"
                    size={16}
                    weight={props.reader && columnOpen() ? "fill" : undefined}
                />
                <Show when={!props.reader}>
                    <span>{s.name}</span>
                </Show>
            </button>
            <Show when={open()}>
                <InsightPanel
                    id={props.id}
                    title={props.title}
                    origin={() => button}
                    onClose={() => setOpen(false)}
                    onPage={(originalPage) =>
                        navigate({
                            page: "reader",
                            taskId: props.id,
                            originalPage,
                        })
                    }
                />
            </Show>
        </Show>
    );
}
