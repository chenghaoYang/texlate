import { pick } from "../../i18n/pick";
import { currentLang } from "../../i18n";

const locale = currentLang() === "zh" ? "zh-CN" : "en-US";
/** 日期只是一个日子，两头都按 UTC 算，换了时区也还是那一天 */
const timeZone = "UTC";
const day = new Intl.DateTimeFormat(locale, {
    month: "long",
    day: "numeric",
    weekday: "long",
    timeZone,
});
const month = new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "long",
    timeZone,
});
/** 2026-12-29 → 12月29日星期二 */
export const dayText = (date: string): string =>
    day.format(new Date(`${date}T12:00Z`));
export const monthText = (date: string): string =>
    month.format(new Date(`${date}T12:00Z`));
/** 那一刻在这台电脑上是哪天，写成 2026-12-29；缺省是现在 */
export const localDate = (at = Date.now()): string =>
    new Intl.DateTimeFormat("sv-SE").format(at);

export const s = pick(
    {
        title: "今日",
        past: "往期",
        backToday: "回到今天",
        rebuild: "重新编排",
        rebuildLocal: "按论文库重新编排",
        rebuildAgent: (name: string) => `请${name}重写这一期`,
        daily: (name: string) => `每天由${name}撰写`,
        dailyOff: "已停止每天撰写",
        invite: "请本机助手撰写…",
        freshReady: "新一期写好了",
        restocked: "书架有新论文",

        arranging: "正在排今天这一期",
        composing: "正在编排第一期",
        composingText: "先读一遍你的论文库，再看看最近有哪些新论文和它们有关。",
        emptyTitle: "今日从你的论文库出发",
        emptyText:
            "放进几篇论文，这里每天会有一期：今天值得读哪篇，几篇之间怎么接上，还有什么没人回答。",
        addPaper: "翻译一篇论文",
        toCharts: "看看榜单",
        choose: "先选几个方向",
        chooseText:
            "选好马上排出今天这一期，论文来自arXiv和alphaXiv。以后你收进论文库的论文，也会算进来。",
        chooseFew: "论文还少，先选几个方向",
        chooseFewText:
            "论文库里的论文还排不出一期。选几个方向，马上从arXiv和alphaXiv上找论文来排。",
        topics: (names: readonly string[]) => names.join("、"),
        /** 读屏念的，名字和话题之间要断开 */
        area: (name: string, topics: readonly string[]) =>
            `${name}：${topics.join("、")}`,
        chooseHint: "可以选好几个",
        chosen: (n: number) => `已选${n}个`,
        start: "排出今天这一期",
        skip: "先跳过",
        toChoose: "选几个方向",
        rechoose: "改选方向",
        searchingText:
            "正在arXiv和alphaXiv上找这几个方向近来的论文，大约要半分钟。",
        nothingTitle: "没有查到新论文",
        nothingText:
            "arXiv和alphaXiv都没有答复，多半是没有联网。连上以后再试一次。",
        fewTitle: "论文还少，排不出一期",
        fewText: "论文库里的论文还少，能说的不多。再放几篇进来，故事会多起来。",
        downTitle: "没有连上本机服务",
        downText: "它可能还在启动，稍等片刻再试一次。",
        failed: "这一期没有排成",
        unwritten: "这一期没有写成。",
        failedText: (reason: string) =>
            `${reason.replace(/[。.]?$/, "。")}下面是本机编排的一期。`,
        offline: "现在没有联网，暂时查不到新论文。",
        retry: "再试一次",

        sources: (list: readonly string[]) =>
            list.length ? `这一期用到${list.join("、")}。` : "",
        left: (n: number) => `还有${n}则没看`,
        readOn: "接着看",
        finished: "今天看完了",
        finishedText: "明天打开时会有新的一期。",
        finishedPast: "这一期看完了",
        finishedShort: "今天先到这里",
        wish: "明天想多看什么",
        wishHint: "选中的会记成关注的方向，明天多找这方面的新论文。",
        wished: (names: readonly string[]) =>
            names.length > 2
                ? `明天会多找这${names.length}个方向的新论文。`
                : `明天会多找${names.map((name) => `「${name}」`).join("和")}的新论文。`,
        tune: "在我的兴趣里调整",
        alone: "这台Mac上没有装助手，所以每一期都由本机编排。",
        toSettings: "去设置里看看",

        open: (title: string) => `打开故事：${title}`,
        ask: "去提问",
        cited: (n: number) => `你库里${n}篇都引用了它`,
        against: (name: string, value: string) => `${name}：${value}`,
        between: (low: string, high: string) =>
            low === high ? low : `${low}到${high}`,
        column: { name: "名称", value: "数值" },
        byline: (minutes: number, by: string) =>
            [minutes ? `约${minutes}分钟` : "", by].filter(Boolean).join("，"),
        byAgent: (name: string) => `${name}撰写`,
        byLocal: "本机编排",
        back: "返回今日",
        backPast: "返回这一期",
        previous: "上一则",
        next: "下一则",
        related: "相关论文",
        askMore: {
            question: "就这个问题继续问",
            paper: (name: string) => `继续问${name}`,
            papers: "继续问这几篇",
        },
        askHint: "想问什么",
        send: "提问",
        gone: "这则故事不在这一期里",
        gonePast: "那天的一期已经不在了",
        copyLink: "复制链接",
        openStory: "打开",

        inviteKicker: "每天一期",
        inviteTitle: (name: string) => `让${name}来写这一页`,
        inviteWho: (name: string) =>
            `用这台Mac上已登录的${name}，每天第一次打开时写一期，约两三分钟。`,
        inviteReads: "会把论文的题目、摘要、分组、精读和相关的原文片段发给它。",
        inviteNever:
            "不碰别的文件。到arXiv和alphaXiv查论文时，只发送主题词、论文编号，和公开论文参考文献里的题名与作者；你上传的文件不会发过去。",
        inviteYes: "每天写一期",
        inviteNo: "先不用",
        inviteOther: "换一家",
        inviteDone: (name: string) => `${name}会每天写一期`,
    },
    {
        title: "Today",
        past: "Past issues",
        backToday: "Back to today",
        rebuild: "Rebuild",
        rebuildLocal: "Rebuild from my library",
        rebuildAgent: (name: string) => `Ask ${name} to rewrite this issue`,
        daily: (name: string) => `Written by ${name} every day`,
        dailyOff: "Daily writing is off",
        invite: "Have an assistant write it…",
        freshReady: "A new issue is ready",
        restocked: "New papers on the shelves",

        arranging: "Laying out today’s issue",
        composing: "Putting together your first issue",
        composingText:
            "Reading through your library, then looking for new papers that relate to it.",
        emptyTitle: "Today starts from your library",
        emptyText:
            "Add a few papers and an issue appears here each day: what is worth reading, how papers connect, and what nobody has answered yet.",
        addPaper: "Translate a paper",
        toCharts: "See the charts",
        choose: "Pick a few topics to start with",
        chooseText:
            "Today’s issue is put together right away from papers on arXiv and alphaXiv. Papers you add to your library later will count too.",
        chooseFew: "Not many papers yet, so pick a few topics",
        chooseFewText:
            "Your library is too small for an issue of its own. Pick a few topics and one is put together right away from arXiv and alphaXiv.",
        topics: (names: readonly string[]) => names.join(", "),
        area: (name: string, topics: readonly string[]) =>
            `${name}: ${topics.join(", ")}`,
        chooseHint: "Pick as many as you like",
        chosen: (n: number) => `${n} selected`,
        start: "Make today’s issue",
        skip: "Skip for now",
        toChoose: "Pick topics",
        rechoose: "Change topics",
        searchingText:
            "Looking for recent papers on these topics on arXiv and alphaXiv. This takes about half a minute.",
        nothingTitle: "No new papers found",
        nothingText:
            "Neither arXiv nor alphaXiv answered, most likely because you’re offline. Try again once you’re connected.",
        fewTitle: "Not enough papers for an issue yet",
        fewText:
            "Your library is still small, so there isn’t much to say yet. Add a few more papers and more stories will appear.",
        downTitle: "Can’t reach the local service",
        downText: "It may still be starting up. Try again in a moment.",
        failed: "This issue couldn’t be put together",
        unwritten: "This issue wasn’t written.",
        failedText: (reason: string) =>
            `${reason.replace(/[。.]?$/, ".")} Below is the issue compiled on this Mac.`,
        offline: "You’re offline, so new papers can’t be looked up for now.",
        retry: "Try again",

        sources: (list: readonly string[]) =>
            list.length ? `Made from ${list.join(", ")}. ` : "",
        left: (n: number) =>
            n > 1 ? `${n} stories left to read` : "One story left to read",
        readOn: "Keep reading",
        finished: "That’s all for today",
        finishedText: "There’ll be a new issue when you open the app tomorrow.",
        finishedPast: "You’ve read this whole issue",
        finishedShort: "That’s it for today",
        wish: "What would you like more of tomorrow?",
        wishHint:
            "Your picks become topics you follow, and tomorrow’s issue looks for more papers on them.",
        wished: (names: readonly string[]) =>
            names.length > 2
                ? `Tomorrow’s issue will look for more papers on these ${names.length} topics.`
                : `Tomorrow’s issue will look for more papers on ${names.join(" and ")}.`,
        tune: "Adjust in My interests",
        alone: "No assistant is installed on this Mac, so every issue is compiled locally. ",
        toSettings: "See Settings",

        open: (title: string) => `Open story: ${title}`,
        ask: "Ask about it",
        cited: (n: number) => `Cited by ${n} papers in your library`,
        against: (name: string, value: string) => `${name}: ${value}`,
        between: (low: string, high: string) =>
            low === high ? low : `${low} to ${high}`,
        column: { name: "Name", value: "Value" },
        byline: (minutes: number, by: string) =>
            [minutes ? `${minutes} min read` : "", by]
                .filter(Boolean)
                .join(", "),
        byAgent: (name: string) => `written by ${name}`,
        byLocal: "compiled on this Mac",
        back: "Back to Today",
        backPast: "Back to this issue",
        previous: "Previous story",
        next: "Next story",
        related: "Papers in this story",
        askMore: {
            question: "Keep asking about this question",
            paper: (name: string) => `Ask about ${name}`,
            papers: "Ask about these papers",
        },
        askHint: "What do you want to know?",
        send: "Ask",
        gone: "That story isn’t in this issue",
        gonePast: "That day’s issue is no longer available",
        copyLink: "Copy Link",
        openStory: "Open",

        inviteKicker: "Every day",
        inviteTitle: (name: string) => `Let ${name} write this page`,
        inviteWho: (name: string) =>
            `Uses the ${name} you’re signed in to on this Mac. One issue the first time you open Today each day, in two or three minutes.`,
        inviteReads:
            "It’s sent paper titles, abstracts, groups, deep reads, and relevant excerpts.",
        inviteNever:
            "No other files are touched. Lookups on arXiv and alphaXiv send only topic words, paper IDs, and the titles and authors that public papers list as references. Files you uploaded are never sent there.",
        inviteYes: "Write it daily",
        inviteNo: "Not now",
        inviteOther: "Use another",
        inviteDone: (name: string) => `${name} will write an issue every day`,
    },
);
