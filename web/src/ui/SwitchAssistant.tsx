// SwitchAssistant —— 助手没写成时的出路：换另一个装了的来写。放在页面写着原因的那句话
// 旁边；已经换过的，说明这次由谁来写。失败不是助手造成的，或者没有别的可换，就什么都不画。

import { createMemo, createSignal, For, onMount, Show } from "solid-js";
import type { AgentName } from "../api/client";
import { pick } from "../i18n/pick";
import {
    assistantName,
    assistantTrials,
    currentAssistant,
    loadTrials,
    switchAssistant,
} from "../stores/assistants";
import { settingsStore } from "../stores/settings";
import { showMenu } from "./menu";

const s = pick(
    {
        use: (name: string) => `换 ${name} 写`,
        now: (name: string) => `这次由 ${name} 来写`,
        failing: (name: string) => `${name}（上次没有成功）`,
        more: "其他助手…",
        any: "换个助手…",
    },
    {
        use: (name: string) => `Use ${name} Instead`,
        now: (name: string) => `${name} will write it this time`,
        failing: (name: string) => `${name} (failed last time)`,
        more: "Other Assistants…",
        any: "Use Another Assistant…",
    },
);

/** 服务写的原因里提到助手，才是换一个能解决的问题 */
const blamed = (reason: string, agent: string): boolean =>
    !!agent &&
    (/助手|assistant/i.test(reason) || reason.includes(assistantName(agent)));

export default function SwitchAssistant(props: {
    /** 服务给出的失败原因，页面自己已经显示 */
    reason: string;
    /** 没写成的是哪个助手 */
    agent: string;
    /** 改好设置之后重试一次 */
    onRetry(): unknown;
    /** 旁边是大按钮时用同样的高度 */
    large?: boolean;
}) {
    /** 知道各家上次的结果以后再画，免得按钮上的名字在指针底下变 */
    const [ready, setReady] = createSignal(false);
    const [busy, setBusy] = createSignal(false);
    onMount(async () => {
        if (!settingsStore.loaded()) void settingsStore.refresh();
        await loadTrials();
        setReady(true);
    });
    const failing = (id: AgentName) => !!assistantTrials()[id]?.error;
    /** 是助手的缘故 */
    const its = () => ready() && blamed(props.reason, props.agent);
    const changed = () => currentAssistant() !== props.agent;
    const others = createMemo(() =>
        its() && !changed()
            ? (settingsStore.agents() ?? []).filter((id) => id !== props.agent)
            : [],
    );
    /** 直接推荐的一个：试过能用的优先；上次就没成功的不推荐 */
    const best = createMemo(
        () =>
            others().find((id) => assistantTrials()[id]?.error === "") ??
            others().find((id) => !failing(id)),
    );
    const rest = () => others().filter((id) => id !== best());
    const go = async (id: AgentName) => {
        setBusy(true);
        await switchAssistant(id, props.onRetry);
        setBusy(false);
    };
    return (
        <Show
            when={others().length}
            fallback={
                <Show when={its() && changed()}>
                    <span class="ui-switch-now">
                        {s.now(assistantName(currentAssistant()))}
                    </span>
                </Show>
            }
        >
            <span class="ui-switch-assistant">
                <For each={best() ? [best()!] : []}>
                    {(id) => (
                        <button
                            type="button"
                            class="ui-pill"
                            classList={{ lg: props.large }}
                            disabled={busy()}
                            onClick={() => void go(id)}
                        >
                            {s.use(assistantName(id))}
                        </button>
                    )}
                </For>
                <Show when={rest().length}>
                    <button
                        type="button"
                        class="ui-link"
                        disabled={busy()}
                        onClick={(e) =>
                            showMenu(
                                e.currentTarget,
                                rest().map((id) => ({
                                    label: failing(id)
                                        ? s.failing(assistantName(id))
                                        : assistantName(id),
                                    run: () => void go(id),
                                })),
                            )
                        }
                    >
                        {best() ? s.more : s.any}
                    </button>
                </Show>
            </span>
        </Show>
    );
}
