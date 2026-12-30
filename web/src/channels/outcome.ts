// outcome —— 试一个模型的结果写给人看：能用时有多快，不能用时为什么、该怎么办。

import type {
    Channel,
    ModelRuntime,
    ProbeModelReport,
    ProbeReport,
} from "../api/client";
import { tidySpaces } from "../text/typeset";
import { s } from "./strings";

export interface Outcome {
    ok: boolean;
    seconds: number;
    /** 毫秒 */
    at: number;
    /** 没有通过的原因 */
    why: string;
    /** 译出来的那句话，只在刚试完时有 */
    sample: string;
    /** 服务自己给出的清单里没有它 */
    unlisted: boolean;
}

const LONGEST = 160;

/** 服务回答里写给人看的那一句。回答可能在中途被截断，所以不当 JSON 整段解析 */
function wordsIn(detail: string): string {
    const found = /"(?:message|detail|msg)"\s*:\s*"((?:[^"\\]|\\.)*)/
        .exec(detail)?.[1]
        // 正好截断在 \u8f7d 的中间，剩下的半个就不要了
        .replace(/\\u[\da-f]{0,3}$/i, "");
    if (!found) return "";
    let words = found;
    try {
        words = JSON.parse(`"${found}"`) as string;
    } catch {
        /* 转义写得不合规矩时照原样写 */
    }
    return words.length > LONGEST ? `${words.slice(0, LONGEST)}…` : words;
}

function byStatus(status: string): string {
    if (status === "402") return s.noMoney;
    if (status === "404") return s.noSuchModel;
    if (status === "429") return s.tooMany;
    const text = `HTTP ${status}`;
    return Number(status) < 500 ? s.badRequest(text) : s.broken(text);
}

export function reasonOf(
    { verdict, detail = "" }: { verdict?: string; detail?: string },
    channel: Pick<Channel, "preset">,
): string {
    const words = wordsIn(detail);
    if (channel.preset === "local-agent") {
        // 转交的程序说的本来就是写给人看的话，开头是命令的名字
        if (words)
            return tidySpaces(
                words.replace(/^(claude|codex|agy|zcode)\s+/i, ""),
            );
        if (verdict === "unreachable") return s.bridgeDown;
    }
    const status = /^HTTP (\d{3})/.exec(detail)?.[1];
    const plain =
        verdict === "http_error" && status
            ? byStatus(status)
            : (s.reasons[verdict ?? ""] ?? s.reasons.http_error);
    return words ? plain + s.quoted(words) : plain;
}

/** 测试用的那句话里，公式和引文由记号代替。换回真实的样子才读得通；换不回来的就是译丢了的 */
const readable = (sample: string): string =>
    tidySpaces(
        sample
            .replaceAll("[[MATH_1]]", "ℓ₂")
            .replaceAll("[[MATH_2]]", "‖x‖")
            .replaceAll("[[CITE_1]]", "[1]")
            .replace(/\\leq?\b/g, "≤")
            .trim(),
    );

export function outcomeOf(
    result: ProbeModelReport,
    stage1: ProbeReport["stage1"],
    channel: Pick<Channel, "preset">,
): Outcome {
    const ok = result.verdict === "usable";
    return {
        ok,
        seconds: result.latency_s ?? 0,
        at: Date.parse(result.at ?? "") || 0,
        // 连服务都没连上时，一个个模型就不再试了，原因写在前一步里
        why: ok
            ? ""
            : reasonOf(
                  result.verdict === "skipped" && stage1 ? stage1 : result,
                  channel,
              ),
        sample: readable(result.sample ?? ""),
        unlisted: result.listed === false,
    };
}

/** 存着的上一次结果 */
export function lastOutcome(
    channel: Channel,
    model: string,
): Outcome | undefined {
    const report = channel.last_probe;
    const results = report?.models ?? {};
    return Object.hasOwn(results, model)
        ? outcomeOf(results[model], report?.stage1, channel)
        : undefined;
}

/** 十秒以内写到小数点后一位，再长就没有必要了 */
export const pace = (seconds: number): string =>
    s.speed(
        String(
            seconds < 9.95
                ? Math.max(0.1, Number(seconds.toFixed(1)))
                : Math.round(seconds),
        ),
    );

/** 最近真的用它译过的论文：多少篇、多快、有没有失败的 */
export const record = (past: ModelRuntime): string =>
    s.history(past.tasks, Math.round(past.avg_duration_s / 60), past.failed);
