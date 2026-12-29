// Notice —— 卡片上面的一句话：今天这一期没有写成，或者现在没有联网。翻看往期时不说这些。

import { createSignal, onCleanup, onMount, Show } from "solid-js";
import SwitchAssistant from "../../ui/SwitchAssistant";
import Title from "../../ui/Title";
import type { Issue } from "./issue";
import { s } from "./strings";

export default function Notice(props: { issue: Issue }) {
    const job = () => props.issue.job();
    const [online, setOnline] = createSignal(navigator.onLine);
    onMount(() => {
        const link = () => setOnline(navigator.onLine);
        window.addEventListener("online", link);
        window.addEventListener("offline", link);
        onCleanup(() => {
            window.removeEventListener("online", link);
            window.removeEventListener("offline", link);
        });
    });
    const Offline = () => (
        <Show when={!online()}>
            <p class="today-notice">
                <Title text={s.offline} />
            </p>
        </Show>
    );
    return (
        <Show when={!props.issue.past()}>
            <Show when={job().status === "error"} fallback={<Offline />}>
                <p class="today-notice" role="status">
                    <span>
                        <b>{s.unwritten}</b>
                        <Title text={s.failedText(job().error)} />
                    </span>
                    <SwitchAssistant
                        reason={job().error}
                        agent={props.issue.agent()}
                        onRetry={() => props.issue.build("agent")}
                    />
                    <button
                        type="button"
                        class="ui-pill"
                        onClick={() =>
                            void props.issue.build(
                                props.issue.daily() ? "agent" : "local",
                            )
                        }
                    >
                        {s.retry}
                    </button>
                </p>
            </Show>
        </Show>
    );
}
