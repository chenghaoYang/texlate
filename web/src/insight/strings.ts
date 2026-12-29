import { pick } from "../i18n/pick";

const clockZh = (seconds: number) =>
    seconds < 60
        ? `${seconds} 秒`
        : `${Math.floor(seconds / 60)} 分 ${String(seconds % 60).padStart(2, "0")} 秒`;
const clockEn = (seconds: number) =>
    `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

export const s = pick(
    {
        name: "精读",
        nameOf: (title: string) => `精读：${title}`,
        openColumn: "打开精读栏",
        closeColumn: "关闭精读栏",
        more: "更多操作",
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
        emptyText: (agent: string) =>
            `${agent} 会通读全文，写成一页：结论、关键数字、做法、证据和疑点，每处都能点回原文。大约一分钟，会用掉一些账号额度。`,
        start: "开始精读",
        loadFailed: "没能读到这篇的精读",
        retry: "再试一次",
        offline: "连不上本机服务，正在重试",

        queued: "马上开始",
        ahead: (n: number) => `前面还有 ${n} 篇，轮到时自动开始`,
        extracting: "正在取出原文",
        readingPages: (n: number) => `正在通读 ${n} 页`,
        thought: (n: number) => `已想约 ${n} 个词元`,
        writing: (part: string) => `正在写「${part}」`,
        elapsed: clockZh,
        leave: "会依次写出结论、关键数字、做法、证据和疑点，约一分钟。写好一段出现一段，可以先去做别的。",
        stop: "停止",

        failedTitle: "这次没有写成",
        stopped: "写到这里停下了。",
        resume: "接着写",
        rewrite: "从头重写",
        rewriteFailed: (why: string) =>
            `重写没有完成：${why}。下面是之前那版。`,
        dropped: (n: number) => `${n} 处没通过核对，已去掉。`,
        abstractOnly: "这篇只有摘要，没有正文，细节和实验都无从核对。",
        unread: (pages: number[]) =>
            `第 ${pages.join("、")} 页没有可读的文字，多半是扫描图。`,
        legacy: "这是早期的文字版。",
        renew: "换成新版精读",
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
        answeringOn: "正在接着写",
        answerStopped: "回答停在这里了。",
        askAgain: "再问一次",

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
            `为当前筛选的 ${n} 篇论文各写一页精读，每篇约一分钟。由 ${agent} 撰写，会用掉账号额度，写好的跳过。`,
        batchBusy: (running: number, waiting: number) =>
            [
                `正在写 ${running} 篇`,
                waiting ? `${waiting} 篇在排队` : "",
                "可以关掉窗口，写好后都在这里",
            ]
                .filter(Boolean)
                .join("，") + "。",
        batchDone: (n: number) => `这 ${n} 篇都写好了。`,
        renewAll: (n: number) => `把 ${n} 篇早期的文字版换成新版精读`,
        renewCost: "换成新版每篇约一分钟，会用掉账号额度。",
        batchNone: "当前筛选里没有可以精读的论文",
        batchNoneText: "翻译完成、有原文 PDF 的论文会出现在这里。",
        rowRunning: (n: number) =>
            n ? `正在写，已写好 ${n} 节` : "正在通读原文",
        rowWaiting: "排队中",
        rowStopped: (n: number) => `停在第 ${n} 节之后`,
        open: "打开",
        startOne: "精读",
        startAll: (n: number) => `精读全部 ${n} 篇`,
        startRest: (n: number) => `精读其余 ${n} 篇`,
        startPicked: (n: number) => `精读所选 ${n} 篇`,
        resumeAll: (n: number) => `接着写完 ${n} 篇`,
        stopAll: "全部停止",
        unpick: "取消选择",
        pickOne: (title: string) => `选中：${title}`,

        agents: {
            claude: "Claude Code",
            codex: "Codex",
            agy: "Antigravity",
            zcode: "ZCode",
        },
        someAgent: "本机的命令行助手",
    },
    {
        name: "Close Reading",
        nameOf: (title: string) => `Close reading: ${title}`,
        openColumn: "Show Close Reading",
        closeColumn: "Hide Close Reading",
        more: "More",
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
        related: "Related in Your Library",
        thread: "Your Questions",
        next: "Worth Asking Next",

        emptyTitle: "No Close Reading Yet",
        emptyText: (agent: string) =>
            `${agent} reads the whole paper and writes one page: the conclusion, key numbers, method, evidence, and doubts, each linked to its page in the paper. It takes about a minute and uses some of your account’s quota.`,
        start: "Start Close Reading",
        loadFailed: "Couldn’t load the close reading",
        retry: "Try Again",
        offline: "Can’t reach the local service. Retrying…",

        queued: "Starting soon",
        ahead: (n: number) =>
            n === 1
                ? "One paper is ahead of this one. It starts automatically."
                : `${n} papers are ahead of this one. It starts automatically.`,
        extracting: "Extracting the text",
        readingPages: (n: number) =>
            n === 1 ? "Reading 1 page" : `Reading ${n} pages`,
        thought: (n: number) => `about ${n} tokens of thinking so far`,
        writing: (part: string) => `Writing “${part}”`,
        elapsed: clockEn,
        leave: "You’ll get the conclusion, key numbers, method, evidence, and doubts, in that order, in about a minute. Each part appears as soon as it’s written, and you can leave and come back.",
        stop: "Stop",

        failedTitle: "The Close Reading Wasn’t Finished",
        stopped: "Stopped here.",
        resume: "Continue",
        rewrite: "Start Over",
        rewriteFailed: (why: string) =>
            `The rewrite didn’t finish: ${why}. This is the previous version.`,
        dropped: (n: number) =>
            n === 1
                ? "One item didn’t pass the check against the paper and was removed."
                : `${n} items didn’t pass the check against the paper and were removed.`,
        abstractOnly:
            "Only the abstract is available, so details and experiments can’t be checked.",
        unread: (pages: number[]) =>
            `No readable text on page ${pages.join(", ")}, probably scanned images.`,
        legacy: "This is an early, text-only version.",
        renew: "Replace with a New Close Reading",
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
        answeringOn: "Still writing",
        answerStopped: "The answer stops here.",
        askAgain: "Ask Again",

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
            `Write a one-page close reading for ${n === 1 ? "the paper" : `each of the ${n} papers`} in the current filter, about a minute apiece. ${agent} does the writing and uses some of your account’s quota. Finished ones are skipped.`,
        batchBusy: (running: number, waiting: number) =>
            `Writing ${running}${waiting ? `, ${waiting} waiting` : ""}. You can close this window. Finished readings will be here.`,
        batchDone: (n: number) =>
            n === 1 ? "This one is done." : `All ${n} are done.`,
        renewAll: (n: number) =>
            n === 1
                ? "Replace 1 Early Text-Only Version"
                : `Replace ${n} Early Text-Only Versions`,
        renewCost:
            " Replacing an early one takes about a minute and uses some of your account’s quota.",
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
        open: "Open",
        startOne: "Read",
        startAll: (n: number) => `Read All ${n}`,
        startRest: (n: number) => `Read the Other ${n}`,
        startPicked: (n: number) => `Read ${n} Selected`,
        resumeAll: (n: number) => `Finish ${n}`,
        stopAll: "Stop All",
        unpick: "Deselect",
        pickOne: (title: string) => `Select: ${title}`,

        agents: {
            claude: "Claude Code",
            codex: "Codex",
            agy: "Antigravity",
            zcode: "ZCode",
        },
        someAgent: "A command line assistant on this Mac",
    },
);
