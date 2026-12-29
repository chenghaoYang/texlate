import { createSignal, Show } from "solid-js";
import Icon from "../components/Icon";
import { currentLang } from "../i18n";
import { settingsStore } from "../stores/settings";
import { navigate } from "../router";
import InsightPanel from "./InsightPanel";

export default function InsightButton(props: {
    id: string;
    title: string;
    reader?: boolean;
}) {
    const [open, setOpen] = createSignal(false);
    const label = currentLang() === "zh" ? "AI 精读" : "AI insights";
    return (
        <Show when={!settingsStore.serverMode()}>
            <button
                type="button"
                class={
                    props.reader
                        ? "tb-btn tb-icon-btn"
                        : "paper-open-index paper-insight"
                }
                aria-label={label}
                title={label}
                onClick={() => setOpen(true)}
            >
                <Icon name="sparkle" size={16} />
                <Show when={!props.reader}>
                    <span>{label}</span>
                </Show>
            </button>
            <Show when={open()}>
                <InsightPanel
                    id={props.id}
                    title={props.title}
                    onClose={() => setOpen(false)}
                    onPage={(originalPage) => {
                        navigate(
                            { page: "reader", taskId: props.id, originalPage },
                            { replace: props.reader },
                        );
                    }}
                />
            </Show>
        </Show>
    );
}
