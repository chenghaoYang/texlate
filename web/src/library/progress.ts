// 把一次翻译说成人话：现在做到哪一步、还要多久；没成的话是什么原因、怎么办。
// 论文库与翻译页说同样的话。

import type { TaskSnapshot } from "../api/client";
import { isTerminal } from "../api/client";
import { pick } from "../i18n/pick";
import { canRead } from "../library";
import { settingsStore } from "../stores/settings";
import { isDocKind } from "../taskFiles";

/** 接下来最该做的一件事：填密钥、换排版引擎、改用网页版，或直接再试 */
export type Remedy = "key" | "engine" | "html" | "retry" | "none";

const s = pick(
    {
        queued: "排队中",
        queuedAfter: (n: number) => `排队中，前面还有 ${n} 篇`,
        fetching: "正在获取源码",
        reading: "正在读取文件",
        parsing: "正在解析",
        preparing: "正在准备翻译",
        translating: (done: number, all: number) => `已译 ${done} / ${all} 段`,
        compiling: "正在排版 PDF",
        packing: "正在生成文件",
        soon: "不到 1 分钟",
        minutes: (n: number) => `约剩 ${n} 分钟`,
        cancelled: "已停止。译好的部分还在，可以接着翻译。",
        interrupted: "翻译中途断开了，可以接着翻译。",
        partial: "有些段落没有译成，保留了原文。",
        partialPdf: "译文已经译好，但没能排成 PDF。",
        ready: "当时没有可用的模型，停在了这里。现在可以接着翻译。",
        resting: "渠道刚才出过错，暂时停用。过几分钟再接着翻译。",
        keyHere: "这篇还缺密钥，填上之后就能接着翻译。",
        unknown: "翻译没有完成。",
        short: {
            cancelled: "已停止",
            interrupted: "中途断开",
            key: "需要密钥",
            ready: "可以接着译",
            engine: "没能排成 PDF",
            partial: "部分译文",
            other: "翻译失败",
        },
    },
    {
        queued: "Waiting",
        queuedAfter: (n: number) => `Waiting, ${n} ahead`,
        fetching: "Getting the source",
        reading: "Reading the file",
        parsing: "Parsing",
        preparing: "Preparing",
        translating: (done: number, all: number) => `${done} of ${all} parts`,
        compiling: "Typesetting",
        packing: "Building the file",
        soon: "Under a minute left",
        minutes: (n: number) => `About ${n} min left`,
        cancelled: "Stopped. What was translated is kept, so you can resume.",
        interrupted: "The translation was cut off. You can resume it.",
        partial: "Some passages were not translated and stay in the original.",
        partialPdf: "The text is translated but could not be typeset as a PDF.",
        ready: "No model was available, so it stopped. You can resume it now.",
        resting:
            "The provider just failed and is paused. Resume in a few minutes.",
        keyHere: "This paper still needs a key. Add one to resume it.",
        unknown: "The translation did not finish.",
        short: {
            cancelled: "Stopped",
            interrupted: "Cut off",
            key: "Needs a key",
            ready: "Ready to resume",
            engine: "No PDF",
            partial: "Partly translated",
            other: "Not translated",
        },
    },
);

const WHY = pick<Record<string, string>>(
    {
        arxiv_fetch: "没能从 arXiv 取到论文。检查网络后再试一次。",
        invalid_arxiv_id: "arXiv 上没有这个编号。",
        not_found: "arXiv 上没有找到这篇论文。",
        no_latex_source:
            "作者没有在 arXiv 提供 LaTeX 源码。可以改用网页版翻译。",
        no_html_source: "arXiv 没有这篇的网页版。可以下载 PDF 再拖进来。",
        parse: "论文源码没能解析。可以下载 PDF 再拖进来。",
        translate: "模型没有译出可用的内容。换个模型再试一次。",
        provider_auth: "渠道没有接受密钥。检查密钥后再试一次。",
        provider_rate: "渠道限制了请求次数。等几分钟再试一次。",
        provider_timeout: "模型太久没有回应。再试一次，或换个模型。",
        provider_error: "渠道返回了错误。再试一次，或换个渠道。",
        validate: "译文没有通过检查。再试一次，或换个模型。",
        placeholder_mismatch: "译文丢了公式或引用。再试一次，或换个模型。",
        compile: "译文已经译好，但没能排成 PDF。换个排版引擎再试一次。",
        inject_reject: "译文没能放回原来的版面。换个排版引擎再试一次。",
        route_reject: "这个排版引擎处理不了这篇论文。换一个再试。",
        fixloop_exhausted: "译文已经译好，但排版一直报错。换个排版引擎再试。",
        fixloop_reject: "译文已经译好，但排版一直报错。换个排版引擎再试。",
        auth_required: "还没有可用的模型渠道。先去设置里填写密钥。",
        unsupported_format: "不支持这种文件。可以换成 PDF、TeX、Word 或 EPUB。",
        upload_too_large: "文件超过 80 MB。压缩后再试，或改用 arXiv 链接。",
        timeout: "翻译超过了时间上限。再试一次会接着已译的部分。",
        scanned_pdf: "这是扫描版 PDF，没有可以翻译的文字。",
        babeldoc_translate: "PDF 没有译完。再试一次。",
        zero_tokens: "模型没有返回内容。换个模型再试一次。",
        share_verify: "共享包没有通过校验，内容可能不完整。",
        share_miss: "没有找到对应的共享包。",
        internal: "TeXlate 内部出错。再试一次。",
    },
    {
        arxiv_fetch: "Couldn’t reach arXiv. Check the network and try again.",
        invalid_arxiv_id: "arXiv has no paper with this ID.",
        not_found: "This paper wasn’t found on arXiv.",
        no_latex_source:
            "The authors didn’t publish LaTeX source. Try the arXiv HTML version.",
        no_html_source:
            "arXiv has no HTML version. Download the PDF and drop it here.",
        parse: "The source couldn’t be parsed. Download the PDF and drop it here.",
        translate:
            "The model returned nothing usable. Try again with another model.",
        provider_auth:
            "The provider rejected the key. Check the key and try again.",
        provider_rate:
            "The provider limited the requests. Try again in a few minutes.",
        provider_timeout:
            "The model took too long to answer. Try again or switch models.",
        provider_error:
            "The provider returned an error. Try again or switch providers.",
        validate:
            "The translation failed its checks. Try again or switch models.",
        placeholder_mismatch:
            "The translation lost formulas or citations. Try again or switch models.",
        compile:
            "The text is translated but could not be typeset. Try another engine.",
        inject_reject:
            "The translation didn’t fit back into the layout. Try another engine.",
        route_reject: "This engine can’t handle the paper. Try another one.",
        fixloop_exhausted:
            "The text is translated but typesetting kept failing. Try another engine.",
        fixloop_reject:
            "The text is translated but typesetting kept failing. Try another engine.",
        auth_required: "No model is set up yet. Add a key in Settings first.",
        unsupported_format:
            "This file type isn’t supported. Use PDF, TeX, Word or EPUB.",
        upload_too_large:
            "The file is over 80 MB. Compress it or use the arXiv link.",
        timeout: "The translation hit the time limit. Try again to resume it.",
        scanned_pdf: "This PDF is a scan with no text to translate.",
        babeldoc_translate: "The PDF wasn’t fully translated. Try again.",
        zero_tokens: "The model returned nothing. Try again with another one.",
        share_verify: "The shared pack failed verification.",
        share_miss: "No matching shared pack was found.",
        internal: "Something failed inside TeXlate. Try again.",
    },
);

/** 一种错误的原因与办法，写成一句话 */
export const reasonOf = (code: string): string => WHY[code] ?? s.unknown;

const REMEDY: Record<string, Remedy> = {
    provider_auth: "key",
    auth_required: "key",
    no_latex_source: "html",
    compile: "engine",
    inject_reject: "engine",
    route_reject: "engine",
    fixloop_exhausted: "engine",
    fixloop_reject: "engine",
    invalid_arxiv_id: "none",
    not_found: "none",
    no_html_source: "none",
    unsupported_format: "none",
    upload_too_large: "none",
    scanned_pdf: "none",
    share_verify: "none",
    share_miss: "none",
};

/** 正在做什么；段数来自任务自己的计数 */
export function stepOf(task: TaskSnapshot): string {
    const ahead = task.queue_position;
    if (task.status === "queued")
        return ahead ? s.queuedAfter(ahead) : s.queued;
    if (task.status === "fetching")
        return task.arxiv_id ? s.fetching : s.reading;
    if (task.status === "parsing") return s.parsing;
    if (task.status === "compiling")
        return isDocKind(task.kind) ? s.packing : s.compiling;
    const { done = 0, total = 0 } = task.counters ?? {};
    return total ? s.translating(done, total) : s.preparing;
}

export const percentOf = (task: TaskSnapshot): number =>
    isTerminal(task.status)
        ? 100
        : Math.max(0, Math.min(100, Math.round(task.progress ?? 0)));

export interface Trouble {
    /** 一两个词，放在封面和列表里 */
    short: string;
    /** 原因与办法，完整的一句 */
    text: string;
    remedy: Remedy;
    /** 不是出了错：自己停下的，或模型已经配好、只等接着译 */
    calm?: true;
}

/**
 * 是不是还得先填密钥。本机上有能用的渠道就不用；多人部署时服务不替人保存密钥，每次都要填。
 * 被渠道拒绝过的看不出好坏，之后在设置里改过渠道才算换好。
 */
function keyMissing(task: TaskSnapshot): boolean {
    if (settingsStore.serverMode()) return true;
    if (task.error?.code === "provider_auth")
        return settingsStore.channelsEditedAt() < task.updated_at;
    return settingsStore.hasCredential() === false;
}

/** 没译成或只译了一部分的原因；一切正常或还在进行时没有 */
export function troubleOf(task: TaskSnapshot): Trouble | undefined {
    if (!isTerminal(task.status) || task.status === "done") return undefined;
    if (task.status === "cancelled")
        return {
            short: s.short.cancelled,
            text: s.cancelled,
            remedy: "retry",
            calm: true,
        };
    if (task.status === "interrupted")
        return {
            short: s.short.interrupted,
            text: s.interrupted,
            remedy: "retry",
        };
    const code = task.error?.code ?? "";
    if (task.status === "needs_auth" || code === "auth_required")
        return keyMissing(task)
            ? {
                  short: s.short.key,
                  text: settingsStore.serverMode()
                      ? s.keyHere
                      : WHY.auth_required,
                  remedy: "key",
              }
            : {
                  short: s.short.ready,
                  text: settingsStore.resting() ? s.resting : s.ready,
                  remedy: "retry",
                  calm: true,
              };
    const known = REMEDY[code] ?? "retry";
    const remedy = known === "key" && !keyMissing(task) ? "retry" : known;
    if (canRead(task))
        return { short: s.short.partial, text: s.partial, remedy };
    return {
        short:
            remedy === "key"
                ? s.short.key
                : remedy === "engine"
                  ? s.short.engine
                  : s.short.other,
        text: reasonOf(code),
        remedy,
    };
}

interface Mark {
    at: number;
    done: number;
}

/** 至少看到这么多段译完、过了这么久，才敢估计剩余时间 */
const ENOUGH = { parts: 3, ms: 12_000, share: 0.1 };

/**
 * 按本次打开后实际看到的速度估计翻译还要多久，译到一成以前不估计。
 * 只算翻译，不含最后的排版。
 */
export function createRemaining(now: () => number = Date.now) {
    const first = new Map<string, Mark>();
    return (task: TaskSnapshot): string => {
        const { done = 0, total = 0 } = task.counters ?? {};
        if (task.status !== "translating" || !total) {
            first.delete(task.task_id);
            return "";
        }
        const mark = first.get(task.task_id);
        if (!mark || done < mark.done) {
            first.set(task.task_id, { at: now(), done });
            return "";
        }
        const passed = now() - mark.at;
        const parts = done - mark.done;
        if (
            parts < ENOUGH.parts ||
            passed < ENOUGH.ms ||
            done / total < ENOUGH.share
        )
            return "";
        const minutes = ((total - done) * passed) / parts / 60_000;
        return minutes < 1 ? s.soon : s.minutes(Math.ceil(minutes));
    };
}

/** 各处共用同一份速度记录，换了页面不必从头估计 */
export const remainingOf = createRemaining();
