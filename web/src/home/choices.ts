// 这次翻译怎么译：语言、模型与选项。没有改动的项跟随设置，只把改过的发给服务。
// 放在模块里，去别的页面再回来时还在；临时密钥只留在内存里，用完就清。

import { createStore } from "solid-js/store";
import type {
    ByokHeaders,
    TargetLang,
    TaskOptions,
    TranslateOptions,
} from "../api/client";
import { clampConcurrency } from "../options";
import { settingsStore } from "../stores/settings";

export interface Choices {
    /** 渠道和模型，空着就用设置里的默认 */
    channel: string;
    model: string;
    /** 手动填写模型名 */
    typed: boolean;
    lang: TargetLang | "";
    engine: NonNullable<TaskOptions["engine"]> | "";
    concurrency?: number;
    guidance?: boolean;
    abstract: boolean;
    title: boolean;
    author: boolean;
    terms: boolean;
    glossary: string;
    prefer: "reuse" | "fresh" | "";
    html: boolean;
    share: boolean;
    main: string;
    key: string;
}

const INITIAL: Choices = {
    channel: "",
    model: "",
    typed: false,
    lang: "",
    engine: "",
    concurrency: undefined,
    guidance: undefined,
    abstract: true,
    title: true,
    author: false,
    terms: true,
    glossary: "",
    prefer: "",
    html: false,
    share: false,
    main: "",
    key: "",
};
/** 语言和模型各有自己的按钮，不算在「选项」里 */
const OUTSIDE = new Set<keyof Choices>(["channel", "model", "typed", "lang"]);

const [choices, setChoices] = createStore<Choices>({ ...INITIAL });
export { choices };

export function choose(patch: Partial<Choices>): void {
    setChoices(patch);
    // 临时密钥有自己的接口地址，不能沿用选中的渠道和它的模型
    if (patch.key?.trim() && choices.channel)
        setChoices({ channel: "", model: "" });
}

/** 选回默认值就不再算改过 */
export function chooseOver<K extends "engine" | "concurrency" | "guidance">(
    name: K,
    value: Choices[K],
    initial: unknown,
): void {
    setChoices(name, value === initial ? INITIAL[name] : value);
}

const isChanged = (name: keyof Choices): boolean => {
    const value = choices[name];
    return typeof value === "string"
        ? value.trim() !== INITIAL[name]
        : value !== INITIAL[name];
};
const OPTIONS = (Object.keys(INITIAL) as (keyof Choices)[]).filter(
    (name) => !OUTSIDE.has(name),
);

/** 「选项」里改动了几项 */
export const changedCount = (): number => OPTIONS.filter(isChanged).length;

export const resetOptions = (): void =>
    setChoices(
        Object.fromEntries(OPTIONS.map((name) => [name, INITIAL[name]])),
    );
export const resetChoices = (): void => setChoices({ ...INITIAL });

/** 用过的临时密钥不留着 */
export const forgetKey = (): void => setChoices("key", "");

export const langOf = (): string =>
    choices.lang || settingsStore.settings()?.target_lang || "zh-CN";

/** 选了手动填写却还没有填 */
export const modelMissing = (): boolean =>
    choices.typed && !choices.model.trim();

/** 开始的那一刻定下来的做法，之后再改选项也不影响这一批 */
export interface Plan {
    byok?: ByokHeaders;
    /** 发给 arXiv 翻译接口；again 是保留旧译本、另译一版 */
    arxiv(again?: boolean): TranslateOptions;
    /** 上传文件时的表单字段 */
    upload: {
        model?: string;
        target_lang?: string;
        main?: string;
        options: object;
    };
    /** 共享包沿用打包时的模型 */
    shared: object;
}

export function plan(): Plan {
    const key = choices.key.trim();
    const model = choices.model.trim() || undefined;
    const target_lang = choices.lang || undefined;
    const glossary = choices.glossary.trim();
    const options: TaskOptions = {
        front_matter: {
            abstract: choices.abstract,
            title: choices.title,
            author: choices.author,
        },
    };
    if (choices.channel && !key) options.channel_id = choices.channel;
    if (!choices.terms) options.auto_glossary = false;
    if (choices.guidance !== undefined)
        options.context_guidance = choices.guidance;
    if (choices.concurrency !== undefined)
        options.concurrency = clampConcurrency(choices.concurrency);
    if (choices.engine) options.engine = choices.engine;
    if (choices.share) options.share_pack = true;

    /** 复用与来源只对 arXiv 论文有意义 */
    const { prefer, html } = choices;
    const packed = { ...options, ...(glossary && { glossary }) };
    const { channel_id: _, ...shared } = packed;
    return {
        byok: key ? { apiKey: key } : undefined,
        arxiv: (again) =>
            ({
                ...(model && { model }),
                ...(target_lang && { target_lang }),
                ...(glossary && { glossary }),
                options: {
                    ...options,
                    ...(again ? { prefer: "fresh" } : prefer ? { prefer } : {}),
                    ...(html && { source: "html" }),
                },
            }) as TranslateOptions,
        upload: {
            model,
            target_lang,
            main: choices.main.trim() || undefined,
            options: packed,
        },
        shared,
    };
}
