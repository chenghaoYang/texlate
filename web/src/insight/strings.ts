import type { InsightPace } from "../api/client";
import { pick } from "../i18n/pick";

const clockZh = (seconds: number) =>
    seconds < 60
        ? `${seconds} 秒`
        : `${Math.floor(seconds / 60)} 分 ${String(seconds % 60).padStart(2, "0")} 秒`;
const clockEn = (seconds: number) =>
    `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** 估计的时长取整：不到一分钟按十秒，十分钟内按半分钟，一个半小时以上按半小时 */
function roughly(seconds: number) {
    const minutes = seconds / 60;
    if (seconds < 55)
        return {
            n: Math.max(1, Math.round(seconds / 10)) * 10,
            unit: "second",
        };
    if (minutes < 10) return { n: Math.round(minutes * 2) / 2, unit: "minute" };
    if (minutes < 90) return { n: Math.round(minutes), unit: "minute" };
    return { n: Math.round(minutes / 30) / 2, unit: "hour" };
}
function spanZh(seconds: number): string {
    const { n, unit } = roughly(seconds);
    const half = n % 1 > 0;
    if (unit === "second") return `${n} 秒`;
    if (unit === "minute") return `${Math.floor(n)} 分${half ? "半" : ""}钟`;
    return `${Math.floor(n)} ${half ? "个半小时" : "小时"}`;
}
function spanEn(seconds: number): string {
    const { n, unit } = roughly(seconds);
    return `${Math.floor(n)}${n % 1 ? "½" : ""} ${unit}${n === 1 ? "" : "s"}`;
}

export const s = pick(
    {
        name: "精读",
        nameOf: (title: string) => `精读：${title}`,
        openColumn: "打开精读栏",
        closeColumn: "关闭精读栏",
        seeInPaper: "在原文里看",
        outline: "目录",
        resize: "精读栏宽度",
        openPaper: "打开论文",

        // 目录与小标题用同一个词
        claim: "结论",
        numbers: "关键数字",
        method: "怎么做",
        evidence: "证据",
        formula: "关键公式",
        explorer: "自己算一算",
        trust: "哪里要当心",
        related: "库里的相关论文",
        thread: "追问",
        next: "接着可以问",

        emptyTitle: "还没有精读",
        emptyText: (agent: string, pace: InsightPace | null) =>
            `${agent} 会通读全文，写成一页：结论、关键数字、做法、证据和疑点，都标明出自第几页。${
                pace ? `通常 ${spanZh(pace.whole)}左右写完，` : ""
            }会用掉一些账号额度。`,
        start: "开始精读",
        unready: {
            pending: {
                title: "译完就能精读",
                text: "这篇还在翻译。翻译完成后，就可以在这里开始精读。",
            },
            failed: {
                title: "还不能精读",
                text: "这篇的翻译没有完成，还没有可以对照的原文。重新翻译后就能开始。",
            },
            missing: {
                title: "这篇没有原文 PDF",
                text: "精读里的每一处都要对回原文 PDF 的页码，这篇没有 PDF，写不了。",
            },
            newer: {
                title: "这篇的精读打不开",
                text: "它由更新版本的 TeXlate 写成，更新后就能看。文件还在，没有动过。",
            },
        },
        loadFailed: "没能读到这篇的精读",
        retry: "再试一次",
        offline: "连不上 TeXlate 服务，正在重试",

        queued: "马上开始",
        ahead: (n: number) => `前面还有 ${n} 篇，轮到时自动开始`,
        extracting: "正在取出原文",
        readingPages: (agent: string, n: number) => `${agent} 正在通读 ${n} 页`,
        thought: (n: number) => `已想约 ${n} 个词元`,
        writing: (part: string) => `正在写“${part}”`,
        elapsed: clockZh,
        usual: ({ first, whole }: InsightPace) => {
            const [some, all] = [spanZh(first), spanZh(whole)];
            return some === all
                ? `通常 ${all}左右写完。`
                : `通常约 ${some}后出现第一段，${all}左右写完。`;
        },
        about: (seconds: number) => `约 ${spanZh(seconds)}`,
        gradual: "写好一段出现一段。",
        late: "这次比平时久一些。",
        leave: (note: string) => `${note}可以先去做别的，写好的都会留着。`,
        stop: "停止",

        failedTitle: "这次没有写成",
        stopped: "写到这里停下了。",
        resume: "接着写",
        rewrite: "从头重写",
        writeBy: (agent: string) => `用 ${agent} 来写`,
        resumeBy: (agent: string) => `用 ${agent} 接着写`,
        rewriteBy: (agent: string) => `用 ${agent} 重写`,
        dismiss: "不再提醒",
        rewriteFailed: (why: string) => `${why}；下面是之前那版。`,
        dropped: (n: number) => `有 ${n} 处没通过原文核对，已去掉。`,
        garbled: (n: number) => `有 ${n} 处格式不对，没能显示。`,
        abstractOnly: "这篇只有摘要，没有正文，细节和实验都无从核对。",
        unread: (pages: number[]) =>
            `第 ${pages.join("、")} 页没有可读的文字，多半是扫描图。`,
        upgrade: "新版精读会画出流程图和关键数据的对比",
        upgradeCost: (time: string) =>
            [time, "会用掉账号额度"].filter(Boolean).join("，"),
        upgradeReady: "已经写好，换过去不用额度",
        renew: "换成新版",
        replaced: "精读换成了新写的一份",
        swapped: "换成了另一份精读",
        kept: (agent: string, date: string) =>
            `另一份是 ${agent} ${date}写的，还留着。`,
        keptEarly: "早期的文字版还留着。",
        swap: "换成那份",
        unfold: "更多",
        unfoldPart: (part: string) => `更多：${part}`,
        written: (agent: string, pages: number, date: string) =>
            pages
                ? `${agent} 通读 ${pages} 页写成，${date}。`
                : `${agent} 写于 ${date}。`,

        ask: "问这篇论文",
        send: "提问",
        stopAnswer: "停止回答",
        answering: "正在原文里找答案",
        answeringOn: "正在写回答",
        answerStopped: "回答停在这里了。",
        askAgain: "再问一次",
        askBy: (agent: string) => `用 ${agent} 来答`,

        batchOpen: "批量精读",
        batchTitle: "批量精读",
        batchViews: "按进度查看",
        batchList: "当前筛选的论文",
        all: "全部",
        done: "已精读",
        active: "进行中",
        failed: "没写完",
        todo: "未精读",
        batchPitch: (n: number, agent: string) =>
            `为当前筛选的 ${n} 篇论文各写一页精读。由 ${agent} 撰写，会用掉账号额度，写好的跳过。`,
        batchBusy: (running: number, waiting: number, time: string) =>
            [
                `正在写 ${running} 篇`,
                waiting && `${waiting} 篇在排队`,
                time && `还要${time}`,
            ]
                .filter(Boolean)
                .join("，") + "。可以关掉窗口，写好后都在这里。",
        batchDone: (n: number) => `这 ${n} 篇都写好了。`,
        renewAll: (n: number) => `把 ${n} 篇早期的文字版换成新版精读`,
        renewCost: "换成新版会用掉账号额度。",
        batchFailed: "没能读到各篇的进度",
        batchNone: "当前筛选里没有可以精读的论文",
        batchNoneText: "翻译完成、有原文 PDF 的论文会出现在这里。",
        rowRunning: (n: number) =>
            n ? `正在写，已写好 ${n} 节` : "正在通读原文",
        rowWaiting: "排队中",
        rowStopped: (n: number) => `停在第 ${n} 节之后`,
        rowKept: (why: string) => `重写没有完成：${why}`,
        open: "打开",
        startOne: "精读",
        startAll: (n: number) => `精读全部 ${n} 篇`,
        startRest: (n: number) => `精读其余 ${n} 篇`,
        startPicked: (n: number) => `精读所选 ${n} 篇`,
        resumeAll: (n: number) => `接着写完 ${n} 篇`,
        stopAll: "全部停止",
        unpick: "取消选择",
        pickOne: (title: string) => `选中：${title}`,
    },
    {
        name: "Close Reading",
        nameOf: (title: string) => `Close reading: ${title}`,
        openColumn: "Show Close Reading",
        closeColumn: "Hide Close Reading",
        seeInPaper: "See in Paper",
        outline: "Contents",
        resize: "Close reading width",
        openPaper: "Open Paper",

        claim: "Conclusion",
        numbers: "Key Numbers",
        method: "How It Works",
        evidence: "The Evidence",
        formula: "The Key Formula",
        explorer: "Try the Numbers",
        trust: "Where to Be Careful",
        related: "Related Papers",
        thread: "Your Questions",
        next: "Worth Asking Next",

        emptyTitle: "No Close Reading Yet",
        emptyText: (agent: string, pace: InsightPace | null) =>
            `${agent} reads the whole paper and writes one page: the conclusion, key numbers, method, evidence, and doubts, each linked to its page in the paper. It ${
                pace ? `usually takes about ${spanEn(pace.whole)} and ` : ""
            }uses some of your account’s quota.`,
        start: "Start Close Reading",
        unready: {
            pending: {
                title: "Ready After Translation",
                text: "This paper is still being translated. Once that’s done, you can start its close reading here.",
            },
            failed: {
                title: "Not Ready Yet",
                text: "The translation didn’t finish, so there’s no original to read from. Translate the paper again to start its close reading.",
            },
            missing: {
                title: "No Original PDF",
                text: "Everything in a close reading links to a page of the original PDF, and this paper doesn’t have one.",
            },
            newer: {
                title: "Can’t Open This Close Reading",
                text: "It was written by a newer version of TeXlate. Update to read it. The file is still there, untouched.",
            },
        },
        loadFailed: "Couldn’t load the close reading",
        retry: "Try Again",
        offline: "Can’t reach the TeXlate service. Retrying…",

        queued: "Starting soon",
        ahead: (n: number) =>
            n === 1
                ? "One paper is ahead of this one. It starts automatically."
                : `${n} papers are ahead of this one. It starts automatically.`,
        extracting: "Extracting the text",
        readingPages: (agent: string, n: number) =>
            `${agent} is reading ${n} page${n === 1 ? "" : "s"}`,
        thought: (n: number) => `about ${n} tokens of thinking so far`,
        writing: (part: string) => `Writing “${part}”`,
        elapsed: clockEn,
        usual: ({ first, whole }: InsightPace) => {
            const [some, all] = [spanEn(first), spanEn(whole)];
            return some === all
                ? `It usually takes about ${all}. `
                : `The first part usually appears in about ${some}, and the whole page in about ${all}. `;
        },
        about: (seconds: number) => `about ${spanEn(seconds)}`,
        gradual: "Each part appears as soon as it’s written. ",
        late: "This one is taking longer than usual. ",
        leave: (note: string) =>
            `${note}You can leave and come back, because everything written is kept.`,
        stop: "Stop",

        failedTitle: "The Close Reading Wasn’t Finished",
        stopped: "Stopped here.",
        resume: "Continue",
        rewrite: "Start Over",
        writeBy: (agent: string) => `Write with ${agent}`,
        resumeBy: (agent: string) => `Continue with ${agent}`,
        rewriteBy: (agent: string) => `Rewrite with ${agent}`,
        dismiss: "Don’t Show Again",
        rewriteFailed: (why: string) => `${why}. This is the previous version.`,
        dropped: (n: number) =>
            n === 1
                ? "One item didn’t pass the check against the paper and was removed."
                : `${n} items didn’t pass the check against the paper and were removed.`,
        garbled: (n: number) =>
            n === 1
                ? "One item was written in the wrong format and couldn’t be shown."
                : `${n} items were written in the wrong format and couldn’t be shown.`,
        abstractOnly:
            "Only the abstract is available, so details and experiments can’t be checked.",
        unread: (pages: number[]) =>
            `No readable text on page${pages.length === 1 ? "" : "s"} ${pages.join(", ")}, probably scanned images.`,
        upgrade:
            "The new version draws the method and compares the key numbers",
        upgradeCost: (time: string) =>
            time
                ? `Takes ${time} and some of your account’s quota`
                : "Uses some of your account’s quota",
        upgradeReady: "Already written, so switching uses no quota",
        renew: "Get New Version",
        replaced: "Replaced with the new close reading",
        swapped: "Switched to the other version",
        kept: (agent: string, date: string) =>
            `Another version, written by ${agent} on ${date}, is still here.`,
        keptEarly: "The early, text-only version is still here.",
        swap: "Switch to It",
        unfold: "more",
        unfoldPart: (part: string) => `more: ${part}`,
        written: (agent: string, pages: number, date: string) =>
            pages
                ? `Written by ${agent} from all ${pages} pages, ${date}.`
                : `Written by ${agent}, ${date}.`,

        ask: "Ask about this paper",
        send: "Ask",
        stopAnswer: "Stop Answering",
        answering: "Looking for the answer in the paper",
        answeringOn: "Writing the answer",
        answerStopped: "The answer stops here.",
        askAgain: "Ask Again",
        askBy: (agent: string) => `Ask ${agent}`,

        batchOpen: "Close Readings",
        batchTitle: "Close Readings",
        batchViews: "Filter by progress",
        batchList: "Papers in the current filter",
        all: "All",
        done: "Done",
        active: "In Progress",
        failed: "Unfinished",
        todo: "Not Started",
        batchPitch: (n: number, agent: string) =>
            `Write a one-page close reading for ${n === 1 ? "the paper" : `each of the ${n} papers`} in the current filter. ${agent} does the writing and uses some of your account’s quota. Finished ones are skipped.`,
        batchBusy: (running: number, waiting: number, time: string) =>
            [
                `Writing ${running}`,
                waiting && `${waiting} waiting`,
                time && `${time} to go`,
            ]
                .filter(Boolean)
                .join(", ") +
            ". You can close this window. Finished readings will be here.",
        batchDone: (n: number) =>
            n === 1 ? "This one is done." : `All ${n} are done.`,
        renewAll: (n: number) =>
            n === 1
                ? "Replace 1 Early Text-Only Version"
                : `Replace ${n} Early Text-Only Versions`,
        renewCost:
            " Replacing the early ones uses some of your account’s quota.",
        batchFailed: "Couldn’t load the progress",
        batchNone: "No Papers to Read in This Filter",
        batchNoneText:
            "Papers appear here once they’re translated and have an original PDF.",
        rowRunning: (n: number) =>
            n === 0
                ? "Reading the paper"
                : `Writing, ${n} part${n === 1 ? "" : "s"} done`,
        rowWaiting: "Waiting",
        rowStopped: (n: number) =>
            `Stopped after ${n} part${n === 1 ? "" : "s"}`,
        rowKept: (why: string) => `The rewrite didn’t finish: ${why}`,
        open: "Open",
        startOne: "Read",
        startAll: (n: number) => `Read All ${n}`,
        startRest: (n: number) => `Read the Other ${n}`,
        startPicked: (n: number) => `Read ${n} Selected`,
        resumeAll: (n: number) => `Finish ${n}`,
        stopAll: "Stop All",
        unpick: "Deselect",
        pickOne: (title: string) => `Select: ${title}`,
    },
);
