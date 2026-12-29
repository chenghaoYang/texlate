import { pick } from "../../i18n/pick";

const clockZh = (seconds: number) =>
    seconds < 60
        ? `${seconds} 秒`
        : `${Math.floor(seconds / 60)} 分 ${String(seconds % 60).padStart(2, "0")} 秒`;
const clockEn = (seconds: number) =>
    `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

const characters = (n: number) =>
    `${n} ${n === 1 ? "character" : "characters"}`;

/** 这次从哪里找答案：指定了几篇、库里有几篇、联不联网 */
export interface Reach {
    picked: number;
    library: number;
    web: boolean;
}

export const s = pick(
    {
        greeting: "想弄清什么？",
        reach: ({ picked, library, web }: Reach) =>
            picked
                ? web
                    ? `先看选中的 ${picked} 篇，再联网找新论文`
                    : `只看选中的 ${picked} 篇，不联网`
                : library
                  ? web
                      ? `先看你库里的 ${library} 篇，再联网找新论文`
                      : `只看你库里的 ${library} 篇，不联网`
                  : web
                    ? "论文库还是空的，会联网找论文来回答"
                    : "论文库还是空的，打开“也找新论文”才有得可答",

        ask: "问题",
        write: "写下问题，用 @ 指定论文",
        followUp: "接着问，用 @ 指定论文",
        askItem: "想问它什么？",
        send: "提问",
        stop: "停止回答",
        addPaper: "指定论文",
        dropPaper: (name: string) => `不再限定《${name}》`,
        dropItem: "不问这一项了",
        web: "也找新论文",
        webHint: "也找新论文：会到 arXiv 上搜，需要联网",
        full: (n: number) => `一次最多指定 ${n} 篇`,
        room: (left: number) =>
            left < 0 ? `多了 ${-left} 字，删短才能问` : `还能写 ${left} 字`,
        papers: "选论文",
        noPaper: (text: string) => `库里没有叫“${text}”的论文`,
        noLibrary: "论文库还是空的，先翻译一篇就能在这里指定",

        desk: "最近在读，点一张只问它",
        ideas: "可以从这些问起",
        among: (names: string[]) =>
            names.length > 2
                ? `${names[0]}等${names.length}篇`
                : names.join("、"),
        recent: "最近问过",
        all: (n: number) => `全部 ${n} 条`,
        turns: (n: number) => (n > 1 ? `${n} 问` : ""),
        answering: "正在回答",
        unfinished: "没有答完",
        history: "问过的",
        find: "搜索问过的",
        nothing: "还没有问过",
        noMatch: (text: string) => `没有问过“${text}”`,
        loadFailed: "没能读到问过的内容",
        retry: "再试一次",

        sending: "正在送出问题",
        queued: "前面还有一个问题在回答，轮到时自动开始",
        offline: "连不上本机服务，正在重试",
        process: (line: string) => `过程：${line}`,
        took: (time: string, papers: number) =>
            papers ? `用时 ${time}，引用 ${papers} 篇` : `用时 ${time}`,
        stopped: (time: string) => `${time}时停下`,
        failed: "没有答完",
        clock: clockZh,
        halted: "回答停在这里了。",
        resume: "接着写",
        again: "重新回答",
        dropped: (n: number) => `有 ${n} 处没通过原文核对，已去掉。`,
        next: "接着可以问",
        latest: "回到最新",
        sources: "引用的论文",
        cited: (paper: string, places: string[]) =>
            `- ${paper}：${places.join("、")}`,
        about: (title: string, name: string, value: string) =>
            `“${title}”里的${name}（${value}）`,
        aboutAsk: (about: string, text: string) => `${about}：${text}`,

        fresh: "问新的",
        more: "更多操作",
        copy: "复制全文",
        remove: "删除这段提问",
        removed: (title: string) => `已删除“${title}”`,
        unread: "没能打开这段提问",
        missing: "这段提问不在了",
        missingWhy: "可能已经删掉，或者是在另一台电脑上问的。",
        another: "问一个新问题",
    },
    {
        greeting: "What do you want to know?",
        reach: ({ picked, library, web }: Reach) => {
            const papers = (n: number) => (n === 1 ? "paper" : `${n} papers`);
            return picked
                ? web
                    ? `Reads the ${papers(picked)} you picked, then looks online`
                    : `Reads only the ${papers(picked)} you picked`
                : library
                  ? web
                      ? `Reads the ${papers(library)} in your library, then looks online`
                      : `Reads only the ${papers(library)} in your library`
                  : web
                    ? "Your library is empty, so this looks online"
                    : "Your library is empty. Turn on “Find new papers” to get an answer";
        },

        ask: "Question",
        write: "Ask a question. Type @ to pick papers",
        followUp: "Ask a follow-up. Type @ to pick papers",
        askItem: "What about it?",
        send: "Ask",
        stop: "Stop answering",
        addPaper: "Pick papers",
        dropPaper: (name: string) => `Stop limiting to ${name}`,
        dropItem: "Don’t ask about this item",
        web: "Find new papers",
        webHint: "Find new papers on arXiv. Needs a connection",
        full: (n: number) => `Pick up to ${n} papers at a time`,
        room: (left: number) =>
            left < 0
                ? `Too long by ${characters(-left)}`
                : `${characters(left)} left`,
        papers: "Papers",
        noPaper: (text: string) => `No paper called “${text}” in your library`,
        noLibrary: "Your library is empty. Translate a paper to pick it here",

        desk: "Recently read. Click one to ask about it alone",
        ideas: "Try asking",
        among: (names: string[]) =>
            names.length > 2
                ? `${names[0]} and ${names.length - 1} more papers`
                : names.join(" and "),
        recent: "Recent",
        all: (n: number) => `All ${n}`,
        turns: (n: number) => (n > 1 ? `${n} questions` : ""),
        answering: "Answering",
        unfinished: "Unfinished",
        history: "Asked before",
        find: "Search past questions",
        nothing: "Nothing asked yet",
        noMatch: (text: string) => `Nothing about “${text}”`,
        loadFailed: "Couldn’t load past questions",
        retry: "Try again",

        sending: "Sending the question",
        queued: "Another question is being answered. Yours starts next",
        offline: "Can’t reach the local service. Trying again",
        process: (line: string) => `Steps: ${line}`,
        took: (time: string, papers: number) =>
            papers
                ? `Took ${time}, cites ${papers} ${papers === 1 ? "paper" : "papers"}`
                : `Took ${time}`,
        stopped: (time: string) => `Stopped after ${time}`,
        failed: "Unfinished",
        clock: clockEn,
        halted: "The answer stopped here.",
        resume: "Continue",
        again: "Start Over",
        dropped: (n: number) =>
            `${n} ${n === 1 ? "part was" : "parts were"} removed after failing the check against the paper.`,
        next: "Ask next",
        latest: "Jump to latest",
        sources: "Papers cited",
        cited: (paper: string, places: string[]) =>
            `- ${paper}: ${places.join(", ")}`,
        about: (title: string, name: string, value: string) =>
            `${name} (${value}) in “${title}”`,
        aboutAsk: (about: string, text: string) => `About ${about}: ${text}`,

        fresh: "Ask something new",
        more: "More",
        copy: "Copy All",
        remove: "Delete This Question",
        removed: (title: string) => `Deleted “${title}”`,
        unread: "Couldn’t open this question",
        missing: "This question isn’t here",
        missingWhy: "It may have been deleted, or asked on another computer.",
        another: "Ask Something New",
    },
);
