// SwitchAssistant —— 助手没写成时的出路：换另一个装了的来写。放在页面写着原因的那句话
// 旁边；已经换过的，说明这次由谁来写。失败不是助手造成的，或者没有别的可换，就什么都不画。

import { createMemo, createSignal, onMount, Show } from "solid-js";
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

/** 没写成的那一次 */
export interface Failed {
    /** 服务给出的失败原因，页面自己已经显示 */
    reason: string;
    /** 没写成的是哪个助手 */
    agent: string;
}

/** 服务写的原因里提到助手，才是换一个能解决的问题 */
const blamed = ({ reason, agent }: Failed): boolean =>
    !!agent &&
    (/助手|assistant/i.test(reason) || reason.includes(assistantName(agent)));

/** 没写成时可以换谁来写；须在组件内调用 */
export function createSwitch(failed: Failed, retry: () => unknown) {
    const [ready, setReady] = createSignal(false);
    const [busy, setBusy] = createSignal(false);
    onMount(async () => {
        if (!settingsStore.loaded()) void settingsStore.refresh();
        await loadTrials();
        setReady(true);
    });
    const failing = (id: AgentName) => !!assistantTrials()[id]?.error;
    const its = () => ready() && blamed(failed);
    const changed = () => currentAssistant() !== failed.agent;
    const others = createMemo(() =>
        its() && !changed()
            ? (settingsStore.agents() ?? []).filter((id) => id !== failed.agent)
            : [],
    );
    const best = createMemo(
        () =>
            others().find((id) => assistantTrials()[id]?.error === "") ??
            others().find((id) => !failing(id)),
    );
    return {
        /** 知道各家上次的结果以后再画，免得按钮上的名字在指针底下变 */
        ready,
        busy,
        failing,
        /** 换过以后，这次由谁来写；不是助手的缘故，或者没有换过，都为空 */
        now: () => (its() && changed() ? currentAssistant() : undefined),
        /** 装了的另外几个 */
        others,
        /** 直接推荐的一个：试过能用的优先；上次就没成功的不推荐 */
        best,
        /** 存好由谁来写，再重试一次 */
        go: async (id: AgentName) => {
            setBusy(true);
            await switchAssistant(id, retry);
            setBusy(false);
        },
    };
}

/** 把几个助手收进菜单，上次没成功的注明 */
export function AssistantMenu(props: {
    choice: ReturnType<typeof createSwitch>;
    of: AgentName[];
}) {
    return (
        <Show when={props.of.length}>
            <button
                type="button"
                class="ui-link"
                disabled={props.choice.busy()}
                onClick={(e) =>
                    showMenu(
                        e.currentTarget,
                        props.of.map((id) => ({
                            label: props.choice.failing(id)
                                ? s.failing(assistantName(id))
                                : assistantName(id),
                            run: () => void props.choice.go(id),
                        })),
                    )
                }
            >
                {props.of.length < props.choice.others().length
                    ? s.more
                    : s.any}
            </button>
        </Show>
    );
}

export default function SwitchAssistant(
    props: Failed & {
        /** 改好设置之后重试一次 */
        onRetry(): unknown;
        /** 旁边是大按钮时用同样的高度 */
        large?: boolean;
    },
) {
    const choice = createSwitch(props, () => props.onRetry());
    return (
        <Show
            when={choice.others().length}
            fallback={
                <Show when={choice.now()}>
                    {(id) => (
                        <span class="ui-switch-now">
                            {s.now(assistantName(id()))}
                        </span>
                    )}
                </Show>
            }
        >
            <span class="ui-switch-assistant">
                <Show when={choice.best()} keyed>
                    {(id) => (
                        <button
                            type="button"
                            class="ui-pill"
                            classList={{ lg: props.large }}
                            disabled={choice.busy()}
                            onClick={() => void choice.go(id)}
                        >
                            {s.use(assistantName(id))}
                        </button>
                    )}
                </Show>
                <AssistantMenu
                    choice={choice}
                    of={choice.others().filter((id) => id !== choice.best())}
                />
            </span>
        </Show>
    );
}
