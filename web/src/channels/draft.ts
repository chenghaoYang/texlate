// draft —— 正在编辑的一个模型服务：从存下的样子或服务商的样板来，查有没有缺的，再变回
// 要送出去的样子。密钥只在用户刚输入的草稿里；已经存下的那个，接口只说有没有，不给内容。

import type {
    Channel,
    ChannelModel,
    ChannelPreset,
    ChannelWrite,
} from "../api/client";
import { serviceName, wireName } from "../modelName";
import { s } from "./strings";

/** 与服务端的上限一致 */
export const MAX_MODELS = 8;
export const MAX_AT_ONCE = 64;

export interface DraftModel {
    /** 界面用来认这一行；改名、换位置都不变 */
    id: number;
    /** 存下时的名称，新加的为空。选着它的设置要跟着改名 */
    was: string;
    model: string;
    redirect_model: string;
    enabled: boolean;
    max_concurrency: number | null;
    reasoning_effort: string;
}

export interface Draft {
    /** 空表示还没有存过 */
    id: string;
    name: string;
    preset: string;
    base_url: string;
    protocol: string;
    max_concurrency: number | null;
    enabled: boolean;
    /** 密钥填在这里，还是让服务去读环境变量 */
    keyFrom: "typed" | "env";
    api_key: string;
    key_env: string;
    clear_credentials: boolean;
    models: DraftModel[];
}

let lastId = 0;
export const draftModel = (from: Partial<ChannelModel> = {}): DraftModel => ({
    id: ++lastId,
    was: "",
    model: from.model ?? "",
    redirect_model: from.redirect_model ?? "",
    enabled: from.enabled ?? true,
    max_concurrency: from.max_concurrency ?? null,
    reasoning_effort: from.reasoning_effort ?? "",
});

export const draftOf = (saved: Channel): Draft => ({
    id: saved.id,
    name: serviceName(saved.name),
    preset: saved.preset,
    base_url: saved.base_url,
    protocol: saved.protocol,
    max_concurrency: saved.max_concurrency ?? null,
    enabled: saved.enabled,
    keyFrom: saved.key_env ? "env" : "typed",
    api_key: "",
    key_env: saved.key_env,
    clear_credentials: false,
    models: saved.models.map((entry) => ({
        ...draftModel(entry),
        was: entry.model,
    })),
});

const blank = (): Draft => ({
    id: "",
    name: "",
    preset: "custom",
    base_url: "",
    protocol: "auto",
    max_concurrency: null,
    enabled: true,
    keyFrom: "typed",
    api_key: "",
    key_env: "",
    clear_credentials: false,
    models: [],
});

/** 服务商写给人看的名字 */
export const providerName = ({ id, name }: ChannelPreset): string =>
    id === "custom" ? s.otherProvider : serviceName(name);

const names = (models: readonly { model: string }[]): string =>
    models.map(({ model }) => model).join("\n");

/** 换服务商时，只替换没有动过的那几项；人已经改过的照旧 */
export function switchPreset(
    draft: Draft,
    presets: readonly ChannelPreset[],
    id: string,
): Partial<Draft> {
    const next = presets.find((preset) => preset.id === id);
    if (!next) return { preset: id };
    const last = presets.find((preset) => preset.id === draft.preset);
    const untouched = (now: string, before = "") =>
        !now.trim() || now === before;
    const change: Partial<Draft> = { preset: id };
    if (untouched(draft.base_url, last?.base_url))
        change.base_url = next.base_url;
    if (untouched(draft.name, last && providerName(last)))
        change.name = id === "custom" ? "" : providerName(next);
    if (untouched(draft.protocol, last?.protocol))
        change.protocol = next.protocol;
    if (untouched(draft.key_env, last?.key_env)) change.key_env = next.key_env;
    if (!draft.id) {
        // 环境变量里已经有这家的密钥，就不必再填一次
        if (!draft.api_key) change.keyFrom = next.has_env_key ? "env" : "typed";
        if (
            untouched(
                names(draft.models),
                names((last?.models ?? []).map((model) => ({ model }))),
            )
        )
            change.models = next.models.map((model) => draftModel({ model }));
    }
    return change;
}

export const newDraft = (
    presets: readonly ChannelPreset[],
    id = "custom",
): Draft => {
    const draft = blank();
    return { ...draft, ...switchPreset(draft, presets, id) };
};

/** 送出去的模型：只填了“发送时用的名称”的，就用它当名称；什么也没填的不要 */
export const toEntry = (row: DraftModel): ChannelModel => {
    const wire = row.redirect_model.trim();
    const model = row.model.trim() || wire;
    return {
        model,
        redirect_model: wire === model ? "" : wire,
        enabled: row.enabled,
        max_concurrency: row.max_concurrency,
        reasoning_effort: row.reasoning_effort,
    };
};

export function toWrite(draft: Draft): ChannelWrite {
    const { keyFrom, clear_credentials: clear } = draft;
    return {
        id: draft.id || undefined,
        name: draft.name.trim(),
        preset: draft.preset,
        base_url: draft.base_url.trim(),
        protocol: draft.protocol,
        max_concurrency: draft.max_concurrency,
        enabled: draft.enabled,
        models: draft.models.map(toEntry).filter((entry) => entry.model),
        api_key: !clear && keyFrom === "typed" ? draft.api_key.trim() : "",
        key_env: !clear && keyFrom === "env" ? draft.key_env.trim() : "",
        ...(clear && { clear_credentials: true }),
    };
}

/** 还不能存的原因；可以存时为空 */
export function problem(draft: Draft): string {
    if (!draft.base_url.trim()) return s.needUrl;
    const all = draft.models.map((row) => toEntry(row).model).filter(Boolean);
    const twice = all.find((name, i) => all.indexOf(name) !== i);
    return twice ? s.sameName(twice) : "";
}

/** 本机与 Tailscale 里的服务多半不看密钥，内建网关要看。没有试过时，服务端也这样认 */
export function keyless({
    preset,
    base_url,
}: Pick<Draft, "preset" | "base_url">): boolean {
    if (preset === "gateway") return false;
    try {
        const { hostname } = new URL(base_url);
        const [a, b] = hostname.split(".").map(Number);
        return (
            /^(localhost|127\.0\.0\.1|\[::1\])$/.test(hostname) ||
            hostname.endsWith(".ts.net") ||
            (a === 100 && b >= 64 && b < 128)
        );
    } catch {
        return false;
    }
}
/** 接口要求明说一个密钥；真正翻译时送的也是它 */
const NO_KEY = "not-needed";

/** 试用草稿时拿什么去问：saved 是让服务用它存着的密钥，key 是用刚输入的这一个 */
export type Access = { saved: Channel } | { key: string };

/** 服务只在地址和密钥都没改过时才肯用存着的密钥；改过了就得有刚输入的。没有办法时为空 */
export function access(draft: Draft, saved?: Channel): Access | undefined {
    const typed = draft.keyFrom === "typed" ? draft.api_key.trim() : "";
    if (typed && !draft.clear_credentials) return { key: typed };
    if (
        saved &&
        !draft.clear_credentials &&
        draft.base_url.trim() === saved.base_url &&
        draft.protocol === saved.protocol &&
        (draft.keyFrom === "env" ? draft.key_env.trim() : "") === saved.key_env
    )
        return { saved };
    return draft.keyFrom === "typed" && keyless(draft)
        ? { key: NO_KEY }
        : undefined;
}

const hostOf = (url: string): string => {
    try {
        return new URL(url.trim()).host;
    } catch {
        return "";
    }
};
/** 换了主机又没有另填密钥时，存着的那个密钥会发给谁；密钥不会换地方时为空 */
export function keyGoesTo(draft: Draft, saved?: Channel): string {
    const kept =
        saved?.has_api_key &&
        draft.keyFrom === "typed" &&
        !draft.clear_credentials &&
        !draft.api_key.trim();
    const host = kept ? hostOf(draft.base_url) : "";
    return host === hostOf(saved?.base_url ?? "") ? "" : host;
}

/** 这一行按存着的设置去试，结果是不是一样 */
export function asSaved(row: DraftModel, saved: Channel): boolean {
    const entry = toEntry(row);
    const before = saved.models.find(({ model }) => model === entry.model);
    return (
        entry.redirect_model === (before?.redirect_model ?? "") &&
        entry.reasoning_effort === (before?.reasoning_effort ?? "")
    );
}

/** 试一个模型时用到的全部设置。有一项变了，之前试的结果就不作数 */
export function basis(draft: Draft, entry: ChannelModel): string {
    const { id, base_url, protocol, keyFrom, api_key, key_env } = draft;
    return JSON.stringify([
        // 密钥存在服务那边，草稿里看不见，所以还要认是哪一个服务
        [id, base_url.trim(), protocol],
        [keyFrom, api_key.trim(), key_env.trim()],
        wireName(entry),
        entry.reasoning_effort,
    ]);
}

/** 填上限用：空着或不是正数表示不限 */
export function atMost(raw: string): number | null {
    const n = Number.parseInt(raw, 10);
    return n > 0 ? Math.min(MAX_AT_ONCE, n) : null;
}

/** openai/gpt-4o 里的 gpt-4o */
export const bareName = (name: string): string =>
    name.slice(name.lastIndexOf("/") + 1);
