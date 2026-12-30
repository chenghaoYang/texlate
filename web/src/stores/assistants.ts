// assistants —— 本机助手：叫什么、上次试的结果、现在由谁来写、换一个来写。
// 装了哪些见 settingsStore.agents()。

import { createSignal } from "solid-js";
import { api, errText, type AgentName, type AgentTrial } from "../api/client";
import { pick } from "../i18n/pick";
import { hrefOf } from "../router";
import { settingRoute } from "../settings/items";
import { settingsStore } from "./settings";
import { toast } from "./toastStore";

const s = pick(
    {
        switched: (name: string) => `以后由 ${name} 来写`,
        settings: "设置",
    },
    {
        switched: (name: string) => `${name} writes from now on`,
        settings: "Settings",
    },
);

/** 两种语言写法相同 */
const NAMES: Record<AgentName, string> = {
    claude: "Claude Code",
    codex: "Codex",
    agy: "Antigravity",
    zcode: "ZCode",
};
export const assistantName = (id: string): string =>
    NAMES[id as AgentName] ?? id;

export type Trials = Partial<Record<AgentName, AgentTrial>>;
const [trials, setTrials] = createSignal<Trials>({});
const [trying, setTrying] = createSignal<readonly AgentName[]>([]);

export {
    /** 各个助手上次试的结果，没试过的不在里面 */
    trials as assistantTrials,
    /** 正在试的，可以同时试几个 */
    trying as assistantsTrying,
};

/** 读上次的结果，不去问助手；没读到就当作没试过 */
export async function loadTrials(): Promise<void> {
    try {
        const saved = await api.agentTrials();
        setTrials(saved.trials);
    } catch {
        /* 少了这份记录不影响选择 */
    }
}

/** 问它一句话，看能不能用；会用掉一点额度，只在用户要求时调用 */
export async function tryAssistant(id: AgentName): Promise<void> {
    if (trying().includes(id)) return;
    setTrying((now) => [...now, id]);
    try {
        const trial = await api.tryAgent(id);
        setTrials((now) => ({ ...now, [id]: trial }));
    } catch (cause) {
        toast.err(errText(cause), { key: `assistant:${id}` });
    } finally {
        setTrying((now) => now.filter((other) => other !== id));
    }
}

/** 精读、提问与今日由谁来写 */
export const currentAssistant = (): AgentName =>
    settingsStore.settings()?.explore_agent ?? "claude";

/** 改由它来写，存好以后重试一次 */
export async function switchAssistant(
    id: AgentName,
    retry: () => unknown,
): Promise<void> {
    try {
        await settingsStore.save({ explore_agent: id });
    } catch (cause) {
        toast.err(errText(cause), { key: "assistant" });
        return;
    }
    toast.ok(s.switched(assistantName(id)), {
        key: "assistant",
        action: {
            label: s.settings,
            href: hrefOf(settingRoute("assistant")),
        },
    });
    retry();
}
