// 模型和它所在的服务写给人看的名字。接口认的那一串（如 gemini-helium-high）由界面写在
// 次要的位置。

import type { Channel, ChannelModel } from "./api/client";
import { pick } from "./i18n/pick";

const { by, services } = pick(
    {
        by: (model: string, app: string) => `${model}（${app}）`,
        services: {
            "本机 Agent": "本机助手",
            "Local Gateway": "本机网关",
            "Alibaba Qwen": "通义千问",
        } as Record<string, string>,
    },
    {
        by: (model: string, app: string) => `${model} (${app})`,
        services: {
            "本机 Agent": "Assistants on This Mac",
            "Alibaba Qwen": "Qwen",
        },
    },
);

/** 安装程序和服务商样板给服务起的名字换成界面上的叫法；人自己起的照写 */
export const serviceName = (name: string): string => services[name] ?? name;

/** 交给本机助手的几个，名字是 TeXlate 自己起的，照字面看不出由谁来译 */
const LOCAL: Record<string, string> = {
    "gemini-helium-high": by("Gemini Helium", "Antigravity"),
    "gpt-6.3-astra": by("GPT-6.3 Astra", "Codex"),
    "claude-local": "Claude Code",
    "agy-local": "Antigravity",
    "zcode-local": "ZCode",
};

/** 不是把第一个字母大写就对的牌子 */
const BRANDS: Record<string, string> = {
    deepseek: "DeepSeek",
    glm: "GLM",
    gpt: "GPT",
    minimax: "MiniMax",
    qwq: "QwQ",
    swe: "SWE",
    vl: "VL",
};

const word = (part: string): string => {
    if (BRANDS[part]) return BRANDS[part];
    // 72b、a22b、128k 是规模；o3 这样的牌子本来就是小写
    if (/^a?\d+(\.\d+)?[bkm]$/.test(part)) return part.toUpperCase();
    return /^o\d/.test(part) ? part : part[0].toUpperCase() + part.slice(1);
};

/** 全小写、用符号连起来的是接口里的写法；带空格、大写或汉字的是人起的，照写 */
const MACHINE = /^[a-z0-9][a-z0-9._:/-]*$/;

function readable(name: string): string {
    if (!MACHINE.test(name)) return name;
    const words = name
        .slice(name.lastIndexOf("/") + 1)
        // 末尾的发布日期
        .replace(/-20\d\d-?\d\d-?\d\d$/, "")
        // claude-haiku-4-5 里的 4-5 是版本号
        .replace(/-(\d{1,2})-(\d{1,2})(?=-|$)/, "-$1.$2")
        .split(/[-_:]+/)
        .filter(Boolean)
        .map(word);
    // GPT-4o、GLM-4.6 的牌子与版本号之间是连字符
    return words.join(" ").replace(/\b([A-Z]{3}) (?=\d)/g, "$1-");
}

/** 给出所在的渠道和它在那里的名字 */
export const modelName = (
    channel: Pick<Channel, "preset">,
    model: string,
): string =>
    (channel.preset === "local-agent" && LOCAL[model]) || readable(model);

/** 真正发给模型服务的名字；渠道里可以另外起一个 */
export const wireName = (entry: ChannelModel): string =>
    entry.redirect_model || entry.model;
