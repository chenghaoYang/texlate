// Assistants —— 精读、提问和今日由哪个本机助手来写。装了不等于能用，所以每个旁边可以
// 试一下；试一次会用掉一点额度，只在点了之后才试。

import { createMemo, For, onMount, Show } from "solid-js";
import type { AgentName, AgentTrial } from "../api/client";
import Icon from "../components/Icon";
import { ago, keepTime } from "../library/when";
import {
    assistantName,
    assistantsTrying,
    assistantTrials,
    loadTrials,
    tryAssistant,
} from "../stores/assistants";
import { settingsStore } from "../stores/settings";
import { Group, Option } from "./form";
import { settingName } from "./items";
import { change, saved } from "./policy";
import { s } from "./strings";

/** 推荐的一个排在最前 */
const INSTALL: [AgentName, string][] = [
    ["claude", "https://code.claude.com/docs/en/setup"],
    ["codex", "https://developers.openai.com/codex/cli"],
    ["agy", "https://antigravity.google/download/"],
    ["zcode", "https://zcode.z.ai/en/docs/install"],
];

/** 逐个试过，除了交给它的内容，这台电脑上的文件确实读不到。ZCode 自带的工具只能按名字
 *  一个个关掉，有没有漏的还没有核实 */
const SEALED: readonly AgentName[] = ["claude", "codex", "agy"];

/** 原因以助手的名字开头，写在它自己那一行里就不必重复 */
const outcome = ({ error, seconds }: AgentTrial): string =>
    error
        ? error.replace(/^(Claude Code|Codex|Antigravity|ZCode) /, "")
        : s.works(Math.max(1, Math.round(seconds)));

function Assistant(props: { id: AgentName }) {
    const chosen = () => saved()?.explore_agent === props.id;
    const trial = () => assistantTrials()[props.id];
    const busy = () => assistantsTrying().includes(props.id);
    const state = () => (
        <Show when={!busy()} fallback={s.trying}>
            <Show when={trial()} fallback={s.untried}>
                {(last) => (
                    <>
                        <Icon
                            name={last().error ? "warning" : "check"}
                            class={last().error ? "set-bad" : "set-good"}
                            size={12}
                        />
                        {s.tried(outcome(last()), ago(last().at))}
                    </>
                )}
            </Show>
        </Show>
    );
    return (
        <Option
            name="assistant"
            label={assistantName(props.id)}
            checked={chosen()}
            note={state()}
            alert={chosen() && !busy() && !!trial()?.error}
            detail={props.id === "agy" ? s.keepsHistory : undefined}
            onChoose={() => void change({ explore_agent: props.id })}
        >
            <button
                type="button"
                class="ui-pill"
                aria-label={s.tryNote(assistantName(props.id))}
                aria-disabled={busy()}
                onClick={() => void tryAssistant(props.id)}
            >
                {s.tryIt}
            </button>
        </Option>
    );
}

function Installed() {
    keepTime();
    onMount(() => void loadTrials());
    const installed = () => settingsStore.agents() ?? [];
    const chosen = () => saved()?.explore_agent;
    /** 选着的那个已经不在这台电脑上了 */
    const gone = createMemo(() => {
        const id = chosen();
        return id && installed().length && !installed().includes(id)
            ? id
            : undefined;
    });
    const sealed = () => SEALED.some((id) => id === chosen());
    return (
        <Group
            title={settingName("assistant")}
            item="assistant"
            note={
                installed().length ? s.assistantNote(sealed()) : s.assistantNone
            }
        >
            <Show when={gone()}>
                {(id) => (
                    <p class="set-alert" role="status">
                        {s.assistantGone(assistantName(id()))}
                    </p>
                )}
            </Show>
            <Show
                when={installed().length}
                fallback={
                    <p class="set-links">
                        <For each={INSTALL}>
                            {([id, href]) => (
                                <a
                                    class="ui-pill"
                                    href={href}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                >
                                    {s.install(assistantName(id))}
                                </a>
                            )}
                        </For>
                    </p>
                }
            >
                <div
                    class="set-options"
                    role="radiogroup"
                    aria-label={settingName("assistant")}
                >
                    <For each={installed()}>
                        {(id) => <Assistant id={id} />}
                    </For>
                </div>
            </Show>
        </Group>
    );
}

/** 远程服务不说它装了哪些，也没有试过的记录可读，这一组就不显示 */
export default function Assistants() {
    return (
        <Show when={settingsStore.agents()}>
            <Installed />
        </Show>
    );
}
