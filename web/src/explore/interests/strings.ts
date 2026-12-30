import { currentLang } from "../../i18n";
import { pick } from "../../i18n/pick";
import type { Amount } from "./lift";

const month = new Intl.DateTimeFormat(
    currentLang() === "zh" ? "zh-CN" : "en-US",
    { year: "numeric", month: "long", timeZone: "UTC" },
);
/** 2026-11 → 2026年11月 */
export const monthText = (text: string): string =>
    month.format(new Date(`${text}-15T12:00Z`));

export const s = pick(
    {
        followed: (name: string) => `已关注「${name}」`,
        followedAll: (n: number) => `已关注${n}个方向`,
        already: (name: string) => `「${name}」已经在你的方向里`,
        unfollowed: (name: string) => `不再关注「${name}」`,
        muted: (name: string) => `已静音「${name}」`,
        unmuted: (name: string) => `已恢复「${name}」`,
        pinned: (name: string) => `「${name}」固定在最前面`,
        unpinned: (name: string) => `不再固定「${name}」`,
        renamed: (name: string) => `已改名为「${name}」`,
        taken: (name: string) => `已经有一个方向叫「${name}」`,
        weighed: (name: string, amount: Amount) =>
            ({
                more: `今日里多看「${name}」`,
                usual: `今日里照常看「${name}」`,
                less: `今日里少看「${name}」`,
                rare: `今日里偶尔看「${name}」`,
            })[amount],
        unweighed: (name: string) => `「${name}」看多看少改回自动`,

        title: "我的兴趣",
        hint: "往上抽，今日里就多看这个方向；塞到底是静音。",
        rack: "每个方向看多还是看少",
        amounts: { more: "多看", usual: "照常", less: "少看", rare: "偶尔" },
        silent: "静音",
        fixed: (name: string) => `${name}，固定在最前面`,
        basis: (papers: number, groups: number) =>
            groups
                ? `从你论文库里的${papers}篇论文和${groups}个分组归出来。`
                : `从你论文库里的${papers}篇论文归出来。`,
        sent: "去arXiv和alphaXiv查新论文时，只发送通用的检索词。",
        failed: "没有读到你的方向",
        failedText: "本机服务可能还在启动，稍等片刻再试一次。",
        retry: "再试一次",

        add: "加一个方向",
        addHint: "写一个方向，比如长上下文",
        addOwn: (name: string) => `关注「${name}」`,
        topics: (names: readonly string[]) => names.join("、"),
        /** 读屏念的，名字和话题之间要断开 */
        area: (name: string, topics: readonly string[]) =>
            topics.length ? `${name}：${topics.join("、")}` : name,
        emptyTitle: "还没有方向",
        emptyText:
            "先挑几个你关心的。以后收进论文库的论文，也会自己归成方向放到这里。",

        rename: "改名",
        name: "方向的名字",
        groupToo: "论文库里的分组也跟着改名。",
        pin: "固定",
        unpin: "取消固定",
        pinHint: "总排在最前面",
        mute: "静音",
        unmute: "恢复",
        muteHint: "今日里不出现它的论文，设置都留着",
        remove: "移除",
        removeHint: (grouped: boolean) =>
            grouped
                ? "不再关注这个方向，论文库里的分组还在"
                : "不再关注这个方向，论文还在论文库里",
        byHand: (amount: string) => `${amount}，你定的`,
        byLibrary: (amount: string) => `${amount}，按论文库里的论文自动定的`,
        asWished: (amount: string) => `${amount}，自己加的方向从这里起步`,
        unweigh: "改回自动",
        openGroup: "在论文库里看",
        unsearchable:
            "查论文时用不上这个名字，今日里暂时不会有它的论文。换一个更常见的说法试试，中英文都行。",

        grouped: (n: number) => `你分在这一组的${n}篇`,
        noticed: (n: number) => `从这${n}篇论文看出来的`,
        own: (n: number) => `论文库里有它的${n}篇`,
        ownNone: "这是你自己加的，论文库里还没有它的论文。",
        all: (n: number) => `全部${n}篇`,
        fewer: "收起",
        brought: (n: number) => `今天的书架因为它多了${n}篇`,
        broughtNone: "今天的书架上没有它的论文",
        broughtMuted: "静音着，今日里不出现它的论文",
        asking: "还没有答案的问题",
        ask: (question: string) => `去提问：${question}`,

        trends: {
            new: "这是刚冒出来的方向",
            rising: "这方面的新论文在变多",
            steady: "这方面的新论文一直这么多",
            fading: "这方面的新论文在变少",
        },
        counts: "每月的新论文",
        shares: (late: string, early: string) =>
            `近三个月平均占同类投稿的${late}，再往前三个月是${early}。`,
        ofMonth: (when: string, count: string, share: string) =>
            share ? `${when}，${count}篇，占${share}` : `${when}，${count}篇`,
        monthHead: "月份",
        countHead: "篇数",
        shareHead: "占同类投稿",
    },
    {
        followed: (name: string) => `Following ${name}`,
        followedAll: (n: number) => `Following ${n} topics`,
        already: (name: string) => `You already follow ${name}`,
        unfollowed: (name: string) => `Stopped following ${name}`,
        muted: (name: string) => `Muted ${name}`,
        unmuted: (name: string) => `Unmuted ${name}`,
        pinned: (name: string) => `Pinned ${name} to the front`,
        unpinned: (name: string) => `Unpinned ${name}`,
        renamed: (name: string) => `Renamed to ${name}`,
        taken: (name: string) => `You already have a topic called ${name}`,
        weighed: (name: string, amount: Amount) =>
            ({
                more: `More ${name} in Today`,
                usual: `The usual amount of ${name} in Today`,
                less: `Less ${name} in Today`,
                rare: `Only a little ${name} in Today`,
            })[amount],
        unweighed: (name: string) => `${name} is back to automatic`,

        title: "My interests",
        hint: "Pull a topic up to see more of it in Today. Push it all the way down to mute it.",
        rack: "How much of each topic to show",
        amounts: { more: "More", usual: "Usual", less: "Less", rare: "Rarely" },
        silent: "Muted",
        fixed: (name: string) => `${name}, pinned to the front`,
        basis: (papers: number, groups: number) => {
            const from = papers === 1 ? "1 paper" : `${papers} papers`;
            if (!groups) return `Worked out from ${from} in your library. `;
            const sorted = groups === 1 ? "1 group" : `${groups} groups`;
            return `Worked out from ${from} and ${sorted} in your library. `;
        },
        sent: "Lookups on arXiv and alphaXiv send only general search terms.",
        failed: "Couldn’t load your topics",
        failedText:
            "The local service may still be starting up. Try again in a moment.",
        retry: "Try again",

        add: "Add a topic",
        addHint: "Name a topic, such as long context",
        addOwn: (name: string) => `Follow ${name}`,
        topics: (names: readonly string[]) => names.join(", "),
        area: (name: string, topics: readonly string[]) =>
            topics.length ? `${name}: ${topics.join(", ")}` : name,
        emptyTitle: "No topics yet",
        emptyText:
            "Pick a few you care about. Papers you add to your library will also be sorted into topics here.",

        rename: "Rename",
        name: "Topic name",
        groupToo: "The group in your library is renamed too.",
        pin: "Pin",
        unpin: "Unpin",
        pinHint: "Always comes first",
        mute: "Mute",
        unmute: "Unmute",
        muteHint: "Its papers stay out of Today; its settings are kept",
        remove: "Remove",
        removeHint: (grouped: boolean) =>
            grouped
                ? "Stop following this topic; the group stays in your library"
                : "Stop following this topic; the papers stay in your library",
        byHand: (amount: string) => `${amount}, set by you`,
        byLibrary: (amount: string) =>
            `${amount}, set automatically from your library`,
        asWished: (amount: string) => `${amount}, where topics you add start`,
        unweigh: "Back to automatic",
        openGroup: "Show in library",
        unsearchable:
            "This name can’t be used to look up papers, so none will appear in Today for now. Try a more common term.",

        grouped: (n: number) =>
            n === 1 ? "1 paper you put here" : `${n} papers you put here`,
        noticed: (n: number) =>
            n === 1 ? "Noticed in 1 paper" : `Noticed in ${n} papers`,
        own: (n: number) =>
            n === 1 ? "1 paper in your library" : `${n} papers in your library`,
        ownNone:
            "You added this topic yourself. Your library has no papers on it yet.",
        all: (n: number) => `All ${n}`,
        fewer: "Show fewer",
        brought: (n: number) =>
            n === 1
                ? "Brought 1 paper to today’s shelves"
                : `Brought ${n} papers to today’s shelves`,
        broughtNone: "None of its papers are on today’s shelves",
        broughtMuted: "Muted, so its papers stay out of Today",
        asking: "Still unanswered",
        ask: (question: string) => `Ask: ${question}`,

        trends: {
            new: "This topic has only just appeared",
            rising: "More and more new papers on this",
            steady: "About as many new papers as before",
            fading: "Fewer new papers on this than before",
        },
        counts: "New papers per month",
        shares: (late: string, early: string) =>
            `${late} of submissions in the field over the last three months, ${early} in the three before.`,
        ofMonth: (when: string, count: string, share: string) =>
            share
                ? `${when}: ${count} papers, ${share}`
                : `${when}: ${count} papers`,
        monthHead: "Month",
        countHead: "Papers",
        shareHead: "Share of the field",
    },
);
