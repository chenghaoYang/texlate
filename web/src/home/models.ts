// 可以用来翻译的模型：各渠道启用的那些，写成人认得的名字。

import type { ChannelModel, ChannelsView } from "../api/client";
import { settingsStore } from "../stores/settings";
import { choices } from "./choices";

/** 本机助手在渠道里的模型名与它的叫法，两种语言相同 */
const ASSISTANTS: Record<string, string> = {
    "claude-local": "Claude Code",
    "gpt-6.3-astra": "Codex · GPT-6.3 Astra",
    "gemini-helium-high": "Antigravity · Gemini Helium",
    "agy-local": "Antigravity",
    "zcode-local": "ZCode",
};

/** 发给渠道的真正名字；渠道可以把它改叫别的 */
const wire = (model: ChannelModel): string =>
    model.redirect_model || model.model;

type Channel = ChannelsView["channels"][number];

function labelOf(channel: Channel, model: string): string {
    if (channel.preset === "local-agent") return ASSISTANTS[model] ?? model;
    const effort = channel.models.find(
        (item) => wire(item) === model,
    )?.reasoning_effort;
    return effort && effort !== "none" ? `${model} · ${effort}` : model;
}

export interface ModelChoice {
    channel: string;
    model: string;
    label: string;
}

/** 按渠道分组；同一渠道里指向同一个模型的几个别名只列一次 */
export function modelGroups(): { name: string; models: ModelChoice[] }[] {
    return (settingsStore.channels()?.channels ?? [])
        .filter((c) => c.enabled && (c.has_api_key || c.has_env_key))
        .map((c) => ({
            name: c.name || c.id,
            models: [
                ...new Set(
                    c.models.filter((m) => m.enabled !== false).map(wire),
                ),
            ].map((model) => ({
                channel: c.id,
                model,
                label: labelOf(c, model),
            })),
        }))
        .filter(({ models }) => models.length);
}

/** 不做选择时会用的模型；还没读到渠道时为空 */
export function defaultModel(): string {
    const view = settingsStore.channels();
    const channel = view?.channels.find((c) => c.id === view.active_id);
    return view && channel ? labelOf(channel, view.active_model) : "";
}

/** 这次选的模型的叫法；没有选时为空 */
export function chosenModel(): string {
    const channel = settingsStore
        .channels()
        ?.channels.find((c) => c.id === choices.channel);
    return channel ? labelOf(channel, choices.model) : choices.model.trim();
}
