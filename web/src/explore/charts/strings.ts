import type { ChartSort, ChartSpan } from "../../api/client";
import { currentLang } from "../../i18n";
import { pick } from "../../i18n/pick";
import { tidySpaces } from "../../text/typeset";

const locale = currentLang() === "zh" ? "zh-CN" : "en";
const relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
const midnight = (at: Date) => new Date(at).setHours(0, 0, 0, 0);

/** 2026-12-28 → 前天；一周以前的写月日，一年以前的写年月 */
export function dayOf(date: string, today = new Date()): string {
    const at = new Date(`${date}T12:00`);
    if (Number.isNaN(at.getTime())) return "";
    const days = Math.round((midnight(today) - midnight(at)) / 86_400_000);
    if (days >= 0 && days < 7) return tidySpaces(relative.format(-days, "day"));
    return at.toLocaleDateString(
        locale,
        days < 365
            ? { month: "long", day: "numeric" }
            : { year: "numeric", month: "long" },
    );
}

export const s = pick(
    {
        title: "榜单",
        sort: "排法",
        sorts: {
            Hot: "热门",
            Recent: "新近",
            Likes: "点赞多",
            Views: "浏览多",
            GitHub: "星标多",
            Comments: "讨论多",
        },
        sortBy: {
            Hot: "按热度排",
            Recent: "按提交时间排",
            Likes: "按点赞排",
            Views: "按浏览排",
            GitHub: "按代码星标排",
            Comments: "按讨论排",
        },
        span: "时间",
        spans: {
            "3 Days": "近3天",
            "7 Days": "近7天",
            "30 Days": "近30天",
            "90 Days": "近90天",
            "All time": "不限时间",
        },
        /** 页头第一句说这是什么榜 */
        about: (sort: ChartSort, span: string) =>
            ({
                Hot: `${span}最热的论文`,
                Recent: "最新提交的论文",
                Likes: `${span}点赞最多的论文`,
                Views: `${span}浏览最多的论文`,
                GitHub: `${span}代码星标最多的论文`,
                Comments: `${span}讨论最多的论文`,
            })[sort],
        ever: "一直以来",
        mine: (about: string, top: number, n: number, ranked: boolean) =>
            `${about}，${ranked ? `前${top}名里` : `最近${top}篇里`}有${n}篇和你在读的有关。`,
        none: (about: string, top: number, ranked: boolean) =>
            `${about}，${ranked ? `前${top}名里` : `最近${top}篇里`}还没有和你在读的直接有关的。`,
        only: (about: string, n: number) =>
            `${about}里，和你在读的有关的有${n}篇。`,
        plain: (about: string) => `${about}。`,
        bare: (about: string) =>
            `${about}。论文库里有了论文以后，这里会标出哪些和你有关。`,
        showOnly: (n: number) => (n > 1 ? `只看这${n}篇` : "只看这一篇"),
        showAll: "看全部",
        onlyMine: "只看和我有关的",

        topics: "方向",
        allTopics: "全部方向",
        chooseTopics: "选方向…",
        topicsAnd: (first: string, n: number) => `${first}等${n}个方向`,
        findTopic: "搜方向",
        kept: "收藏的方向",
        common: "大家常看的",
        themes: "研究主题",
        fields: "学科",
        noTopic: "没有这个方向",
        keep: (name: string) => `收藏「${name}」`,
        unkeep: (name: string) => `取消收藏「${name}」`,
        topicsFailed: "没有取到方向。",

        more: "更多",
        refresh: "重新取榜单",
        waiting: "正在取榜单",
        fetching: "正在取后面的",
        until: (n: number, ranked: boolean) =>
            ranked ? `看到第${n}名为止。` : `最近的${n}篇就到这里。`,
        source: "名次来自alphaXiv。",
        stale: (when: string) => `没有取到新的，这是${when}的榜单。`,
        retry: "再试一次",
        downTitle: "没有取到榜单",
        downText:
            "可能没有联网，也可能是alphaXiv没有答复。本机也没有存过这一张。",
        moreFailed: "后面的没有取到。",
        /** wider 是时间还能放宽；已经不限时间，或本来就不看时间时不能 */
        emptyTitle: (wider: boolean) =>
            wider ? "这段时间里没有论文" : "还没有论文",
        emptyText: (picked: boolean, wider: boolean) => {
            if (picked)
                return wider
                    ? "所选的方向最近还没有上榜的，放宽时间或换个方向看看。"
                    : "alphaXiv上还没有所选方向的论文，换个方向看看。";
            return wider
                ? "alphaXiv上还没有这段时间的榜单，放宽时间看看。"
                : "alphaXiv这会儿没有给出论文，过一会儿再来看看。";
        },
        noneTitle: (n: number, ranked: boolean) =>
            `${ranked ? `前${n}名里` : `最近的${n}篇里`}没有和你有关的`,
        /** last 是最近读的那篇，没有就不提；picked 是只看了几个方向，wider 是时间还能放宽 */
        noneText: (
            themes: readonly string[],
            last: string,
            picked: boolean,
            wider: boolean,
        ) => {
            const compared = [
                themes.length
                    ? `比对的是你的${themes.length}个方向：${themes.map((name) => `「${name}」`).join("")}`
                    : "比对的是你论文库里的论文",
                last && `最近读的是${last}`,
            ];
            const ways = [wider && "放宽时间", picked && "多选几个方向"];
            const advice = ways.filter(Boolean).join("，或者");
            return (
                compared.filter(Boolean).join("，") +
                (advice ? `。${advice}，也许就有了。` : "。")
            );
        },
        seek: "接着往后找",
        widen: "看近30天",
        clearTopics: "看全部方向",

        search: "搜论文",
        searchNote: "在你的论文库和alphaXiv里搜。",
        searching: "正在搜论文",
        found: (n: number) => `找到${n}篇`,
        inLibrary: "在你的论文库里",
        elsewhere: "alphaXiv上的论文",
        noHits: (query: string) => `没有找到“${query}”`,
        noHitsText: "论文库和alphaXiv上都没有，换几个英文词试试。",
        notOwned: (query: string) => `论文库里没有“${query}”`,
        noOthers: "alphaXiv上没有别的论文对得上。",
        needEnglish: "论文库以外的论文要用英文搜。",
        searchFailed: "alphaXiv没有答复，论文库以外的暂时搜不了。",
    },
    {
        title: "Charts",
        sort: "Order",
        sorts: {
            Hot: "Hot",
            Recent: "New",
            Likes: "Liked",
            Views: "Viewed",
            GitHub: "Starred",
            Comments: "Discussed",
        },
        sortBy: {
            Hot: "Hottest",
            Recent: "Newest",
            Likes: "Most Liked",
            Views: "Most Viewed",
            GitHub: "Most Starred Code",
            Comments: "Most Discussed",
        },
        span: "Period",
        spans: {
            "3 Days": "Past 3 days",
            "7 Days": "Past 7 days",
            "30 Days": "Past 30 days",
            "90 Days": "Past 90 days",
            "All time": "All time",
        },
        about: (sort: ChartSort, span: string) =>
            ({
                Hot: `The hottest papers ${span}`,
                Recent: "The newest papers",
                Likes: `The most liked papers ${span}`,
                Views: `The most viewed papers ${span}`,
                GitHub: `The papers with the most starred code ${span}`,
                Comments: `The most discussed papers ${span}`,
            })[sort],
        ever: "of all time",
        mine: (about: string, top: number, n: number, ranked: boolean) =>
            `${about}. ${n} of the ${ranked ? "top" : "latest"} ${top} ${n === 1 ? "relates" : "relate"} to what you’re reading.`,
        none: (about: string, top: number, ranked: boolean) =>
            `${about}. None of the ${ranked ? "top" : "latest"} ${top} relates directly to what you’re reading yet.`,
        only: (about: string, n: number) =>
            `${about}, down to the ${n === 1 ? "one that relates" : `${n} that relate`} to what you’re reading.`,
        plain: (about: string) => `${about}.`,
        bare: (about: string) =>
            `${about}. Once your library has papers, the ones that relate to yours are marked here.`,
        showOnly: (n: number) =>
            n > 1 ? "Show only those" : "Show only that one",
        showAll: "Show all",
        onlyMine: "Only What Relates to Me",

        topics: "Topics",
        allTopics: "All topics",
        chooseTopics: "Choose Topics…",
        topicsAnd: (first: string, n: number) => `${first} and ${n - 1} more`,
        findTopic: "Find a topic",
        kept: "Favorites",
        common: "Popular",
        themes: "Themes",
        fields: "Fields",
        noTopic: "No such topic",
        keep: (name: string) => `Add “${name}” to Favorites`,
        unkeep: (name: string) => `Remove “${name}” from Favorites`,
        topicsFailed: "The topics didn’t load.",

        more: "More",
        refresh: "Reload Chart",
        waiting: "Loading the chart",
        fetching: "Loading more",
        until: (n: number, ranked: boolean) =>
            ranked
                ? `The chart stops at number ${n}.`
                : `Those are the latest ${n}.`,
        source: " Rankings come from alphaXiv.",
        stale: (when: string) =>
            `Couldn’t get a newer chart. This one is from ${when}.`,
        retry: "Try again",
        downTitle: "The chart didn’t load",
        downText:
            "You may be offline, or alphaXiv isn’t answering. There’s no earlier copy on this Mac either.",
        moreFailed: "The rest didn’t load. ",
        emptyTitle: (wider: boolean) =>
            wider ? "No papers in this period" : "No papers yet",
        emptyText: (picked: boolean, wider: boolean) => {
            if (picked)
                return wider
                    ? "Nothing on the chart for these topics yet. Try a longer period or other topics."
                    : "alphaXiv has no papers on these topics yet. Try other topics.";
            return wider
                ? "alphaXiv has no chart for this period yet. Try a longer one."
                : "alphaXiv didn’t return any papers just now. Try again in a while.";
        },
        noneTitle: (n: number, ranked: boolean) =>
            `None of the ${ranked ? "top" : "latest"} ${n} relates to you`,
        noneText: (
            themes: readonly string[],
            last: string,
            picked: boolean,
            wider: boolean,
        ) => {
            const ways = [wider && "a longer period", picked && "more topics"];
            const advice = ways.filter(Boolean).join(" or ");
            return [
                themes.length
                    ? `They were compared with your ${themes.length === 1 ? "topic" : `${themes.length} topics`}: ${themes.join("; ")}.`
                    : "They were compared with the papers in your library.",
                last && `You last read ${last}.`,
                advice &&
                    `${advice[0].toUpperCase()}${advice.slice(1)} may turn some up.`,
            ]
                .filter(Boolean)
                .join(" ");
        },
        seek: "Look further down",
        widen: "See the past 30 days",
        clearTopics: "See all topics",

        search: "Search papers",
        searchNote: "Searching your library and alphaXiv.",
        searching: "Searching",
        found: (n: number) => (n === 1 ? "1 paper found" : `${n} papers found`),
        inLibrary: "In your library",
        elsewhere: "On alphaXiv",
        noHits: (query: string) => `Nothing found for “${query}”`,
        noHitsText: "It’s not in your library or on alphaXiv. Try other words.",
        notOwned: (query: string) => `“${query}” isn’t in your library`,
        noOthers: "Nothing else on alphaXiv matches.",
        needEnglish: "Search in English to find papers outside your library.",
        searchFailed:
            "alphaXiv isn’t answering, so only your library was searched.",
    },
);

/** 句子里怎么说时间：「近7天」「一直以来」；英文是 of the past 7 days */
export const spanText = (span: ChartSpan): string =>
    span === "All time"
        ? s.ever
        : currentLang() === "zh"
          ? s.spans[span]
          : `of the ${s.spans[span].toLowerCase()}`;
