// 模型服务测试共用的假服务：在内存里照服务端的规矩存一张清单。测试照着人的用法去点，
// 再看清单最后存成了什么，不必逐个核对请求。

import type { Mock } from "vitest";
import type {
    Channel,
    ChannelModel,
    ChannelPreset,
    ChannelRoute,
    ChannelsView,
    ChannelWrite,
    ModelRuntime,
    ProbeModelReport,
    ProbeReport,
} from "../api/client";
import { wireName } from "../modelName";

export const entry = (
    model: string,
    more: Partial<ChannelModel> = {},
): ChannelModel => ({
    model,
    redirect_model: "",
    enabled: true,
    max_concurrency: null,
    reasoning_effort: "",
    ...more,
});

/** 一个填了密钥的 DeepSeek */
export const service = (id: string, more: Partial<Channel> = {}): Channel => ({
    id,
    name: "DeepSeek",
    preset: "deepseek",
    base_url: "https://api.deepseek.com",
    protocol: "openai",
    models: [entry("deepseek-chat")],
    priority: 10,
    max_concurrency: null,
    enabled: true,
    has_api_key: true,
    key_env: "",
    has_env_key: false,
    last_probe: null,
    ...more,
});

/** 转交给本机助手的那一个，名字是安装程序起的 */
export const helper = (more: Partial<Channel> = {}): Channel =>
    service("mac", {
        name: "本机 Agent",
        preset: "local-agent",
        base_url: "http://127.0.0.1:19696",
        models: [entry("gemini-helium-high"), entry("claude-local")],
        ...more,
    });

/** 先后与服务端给出的一致：本机的两种在前 */
export const PRESETS: ChannelPreset[] = [
    {
        id: "gateway",
        name: "Local Gateway",
        protocol: "openai",
        base_url: "http://127.0.0.1:3033",
        models: ["swe-2-medium"],
        key_env: "TEXLATE_API_KEY",
        has_env_key: false,
    },
    {
        id: "local-agent",
        name: "本机 Agent",
        protocol: "openai",
        base_url: "http://127.0.0.1:19696/v1",
        models: ["gpt-6.3-astra"],
        key_env: "",
        has_env_key: false,
    },
    {
        id: "deepseek",
        name: "DeepSeek",
        protocol: "openai",
        base_url: "https://api.deepseek.com",
        models: ["deepseek-chat"],
        key_env: "DEEPSEEK_API_KEY",
        has_env_key: false,
    },
    {
        id: "openai",
        name: "OpenAI",
        protocol: "openai",
        base_url: "https://api.openai.com/v1",
        models: ["gpt-6-mini"],
        key_env: "OPENAI_API_KEY",
        has_env_key: true,
    },
    {
        id: "custom",
        name: "Custom",
        protocol: "auto",
        base_url: "",
        models: [],
        key_env: "",
        has_env_key: false,
    },
];

/** 试一个模型的结果；不写就是能用，1.2 秒 */
export const answer = (
    more: Partial<ProbeModelReport> = {},
): ProbeModelReport => ({
    verdict: "usable",
    latency_s: 1.2,
    at: new Date().toISOString(),
    detail: "",
    sample: "",
    listed: true,
    ...more,
});
export const report = (
    models: Record<string, ProbeModelReport>,
    stage1: Partial<ProbeReport["stage1"]> = {},
): ProbeReport => ({
    at: new Date().toISOString(),
    key_fp: "fp",
    stage1: { verdict: "ok", models: [], detail: "", ...stage1 },
    models,
});

export interface Fake {
    channels: Channel[];
    route: ChannelRoute;
    /** 整个服务连着出错，先停几分钟的 */
    cooling: string[];
    /** 只有这几个模型出错，服务里别的照用 */
    stuck: string[];
    history: ModelRuntime[];
    presets: ChannelPreset[];
    /** 服务给出的模型清单 */
    catalogue: string[];
    /** 试某个模型时怎么回答；不写就是能用 */
    answers: Record<
        string,
        ProbeModelReport | Promise<ProbeModelReport> | undefined
    >;
}

export type ApiName =
    | "getChannels"
    | "putChannels"
    | "setChannelRoute"
    | "getChannelPresets"
    | "probeChannel"
    | "channelRuntime";

/** 把假接口接到一份可以随意改的清单上，返回这份清单 */
export function serve(
    mocks: Record<ApiName, Mock>,
    channels: Channel[] = [],
    route: ChannelRoute = { channel_id: "auto", model: "" },
): Fake {
    const fake: Fake = {
        channels,
        route,
        cooling: [],
        stuck: [],
        history: [],
        presets: PRESETS,
        catalogue: [],
        answers: {},
    };
    let made = 0;

    /** 新的翻译会用哪一个，与服务端选择的规矩一致 */
    const pick = (): [Channel, ChannelModel] | undefined => {
        const { channel_id: id = "auto", model: want = "" } = fake.route;
        const working = ({ models }: Channel) =>
            models.filter(
                (each) =>
                    each.enabled !== false && !fake.stuck.includes(each.model),
            );
        const able = fake.channels
            .filter((channel) =>
                id === "auto"
                    ? channel.preset !== "local-agent"
                    : channel.id === id,
            )
            .filter(
                ({ enabled, id: its }) =>
                    enabled && !fake.cooling.includes(its),
            )
            .sort((a, b) => b.priority - a.priority);
        for (const channel of able) {
            const exact = working(channel).find(
                (each) => want && each.model === want,
            );
            if (exact) return [channel, exact];
        }
        for (const channel of able) {
            const [first] = working(channel);
            if (first && !(want && channel.preset === "local-agent"))
                return [channel, first];
        }
        return undefined;
    };
    /** 本机的不用密钥；别的没有填，就要看空着试没试通 */
    const lacksKey = (channel: Channel) =>
        !channel.has_api_key &&
        !channel.has_env_key &&
        !channel.base_url.startsWith("http://127.0.0.1") &&
        !Object.values(channel.last_probe?.models ?? {}).some(
            ({ verdict }) => verdict === "usable",
        );
    /** 现在提交能不能译。都在歇着时密钥是好的，只是要等 */
    const readiness = (now = pick()): ChannelsView["service"] => {
        if (now) return lacksKey(now[0]) ? "missing" : "ready";
        return fake.cooling.length || fake.stuck.length ? "resting" : "missing";
    };
    const view = (): ChannelsView => {
        const now = pick();
        return structuredClone({
            channels: fake.channels.map((channel) => ({
                ...channel,
                needs_key: lacksKey(channel),
            })),
            route: fake.route,
            active_id: now?.[0].id ?? "",
            active_model: now ? wireName(now[1]) : "",
            cooling: fake.cooling,
            service: readiness(now),
        });
    };

    const saved = (row: ChannelWrite): Channel => {
        const old = fake.channels.find(({ id }) => id === row.id);
        const cleared = !!row.clear_credentials;
        const typed = !cleared && !!row.api_key;
        const env = cleared || typed ? "" : row.key_env || old?.key_env || "";
        const moved = old?.base_url !== row.base_url || typed || cleared;
        return {
            ...service(row.id || `new-${++made}`),
            name: row.name ?? "",
            preset: row.preset ?? "custom",
            base_url: row.base_url,
            protocol: row.protocol ?? "auto",
            models: (row.models ?? []).map((each) => ({
                ...entry(each.model),
                ...each,
            })),
            priority: row.priority ?? 0,
            max_concurrency: row.max_concurrency ?? null,
            enabled: row.enabled ?? true,
            has_api_key:
                typed || (!cleared && !row.key_env && !!old?.has_api_key),
            key_env: env,
            has_env_key: !!env && !!old?.has_env_key,
            last_probe: moved ? null : (old?.last_probe ?? null),
        };
    };

    mocks.getChannels.mockImplementation(async () => view());
    mocks.putChannels.mockImplementation(
        async (rows: ChannelWrite[], next?: ChannelRoute) => {
            fake.channels = rows.map(saved);
            if (next) fake.route = next;
            const { channel_id: id = "auto" } = fake.route;
            if (id !== "auto" && !fake.channels.some((each) => each.id === id))
                fake.route = { channel_id: "auto", model: "" };
            return view();
        },
    );
    mocks.setChannelRoute.mockImplementation(async (next: ChannelRoute) => {
        fake.route = next;
        return view();
    });
    mocks.getChannelPresets.mockImplementation(async () => ({
        presets: fake.presets,
    }));
    mocks.channelRuntime.mockImplementation(async () => ({
        limit: 20,
        models: fake.history,
    }));
    mocks.probeChannel.mockImplementation(
        async (ask: { id?: string; models?: (string | ChannelModel)[] }) => {
            const names = (ask.models ?? []).map((each) =>
                typeof each === "string" ? each : each.model,
            );
            const results = await Promise.all(
                names.map(async (name) => [
                    name,
                    (await fake.answers[name]) ?? answer(),
                ]),
            );
            const full = report(
                Object.fromEntries(results) as Record<string, ProbeModelReport>,
                { models: fake.catalogue },
            );
            // 有一个能用，停着的就恢复
            const good = Object.entries(full.models ?? {})
                .filter(([, { verdict }]) => verdict === "usable")
                .map(([name]) => name);
            if (good.length)
                fake.cooling = fake.cooling.filter((id) => id !== ask.id);
            fake.stuck = fake.stuck.filter((name) => !good.includes(name));
            fake.channels = fake.channels.map((channel) =>
                channel.id === ask.id
                    ? {
                          ...channel,
                          last_probe: {
                              ...full,
                              models: {
                                  ...channel.last_probe?.models,
                                  // 译文只给正在试的人看，不存
                                  ...Object.fromEntries(
                                      Object.entries(full.models ?? {}).map(
                                          ([name, its]) => [
                                              name,
                                              { ...its, sample: "" },
                                          ],
                                      ),
                                  ),
                              },
                          },
                      }
                    : channel,
            );
            return full;
        },
    );
    return fake;
}
