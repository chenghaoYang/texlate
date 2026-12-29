// 阅读器工具栏里开合精读栏的按钮。

import { Show } from "solid-js";
import Icon from "../components/Icon";
import { settingsStore } from "../stores/settings";
import { columnOpen, setColumnOpen } from "./column";
import { s } from "./strings";

export default function InsightButton(props: { class?: string }) {
    const label = () => (columnOpen() ? s.closeColumn : s.openColumn);
    return (
        <Show when={!settingsStore.serverMode()}>
            <button
                type="button"
                class={props.class}
                aria-label={label()}
                title={label()}
                aria-pressed={columnOpen()}
                onClick={() => setColumnOpen((on) => !on)}
            >
                <Icon
                    name="sparkle"
                    size={16}
                    weight={columnOpen() ? "fill" : undefined}
                />
            </button>
        </Show>
    );
}
