// 论文条目、右键菜单与速览的文案。

import { currentLang } from "../i18n";
import { pick } from "../i18n/pick";

const compact = new Intl.NumberFormat(currentLang() === "zh" ? "zh-CN" : "en", {
    notation: "compact",
    maximumFractionDigits: 1,
});
const plural = (n: number, one: string, many: string) =>
    `${compact.format(n)} ${n === 1 ? one : many}`;

export const s = pick(
    {
        open: "打开",
        peek: "速览",
        space: "空格",
        save: "稍后读",
        /** 地方小时的短写法 */
        saveBrief: "稍后读",
        saved: "已保存",
        unsave: "移出稍后读",
        translate: "翻译",
        translating: (percent: number) =>
            percent ? `翻译中${percent}%` : "翻译中",
        progress: "看翻译进度",
        ask: "提问",
        more: "多推荐这类",
        less: "少推荐这类",
        hide: "不再推荐这篇",
        site: "在alphaXiv上看",
        siteBrief: "看原页",
        sameTopic: "同一方向的榜单",
        copy: "复制链接",
        cite: "复制引用",
        cited: (n: number, missing: number) =>
            `已复制${n > 1 ? ` ${n} 篇的` : ""} BibTeX 引用` +
            (missing ? `，另外 ${missing} 篇没有查到作者` : ""),
        citing: "正在向 arXiv 查作者和年份…",
        stopCiting: "不等了",
        citeMissing: "没有从 arXiv 查到作者和年份，过一会儿再试",
        copyFailed: "没能写入剪贴板，请再试一次",
        support: (n: number) => (n > 1 ? `依据这${n}篇` : "依据这一篇"),
        views: (n: number) => `${compact.format(n)}次浏览`,
        likes: (n: number) => `${compact.format(n)}个赞`,
        stars: (n: number) => `${compact.format(n)}颗星`,

        // 速览
        broken: "这一篇的速览没能显示出来",
        side: "首页",
        zh: "译文",
        en: "原文",
        numbers: "关键数字",
        figure: (label: string) => (label ? `图${label}` : "原图"),
        authors: (names: string[], all: boolean) =>
            names.join("、") + (all ? "" : "等"),
        guide: {
            originalProblem: "解决什么问题",
            solution: "怎么做",
            results: "得到什么",
        },
        guideFrom: "导读来自alphaXiv",
        guideForeign: "alphaXiv上还没有中文导读，下面是英文的。",
    },
    {
        open: "Open",
        peek: "Quick Look",
        space: "Space",
        save: "Save for Later",
        saveBrief: "Save",
        saved: "Saved",
        unsave: "Remove from Saved",
        translate: "Translate",
        translating: (percent: number) =>
            percent ? `Translating ${percent}%` : "Translating",
        progress: "See Translation Progress",
        ask: "Ask",
        more: "Suggest More Like This",
        less: "Suggest Less Like This",
        hide: "Don’t Suggest Again",
        site: "View on alphaXiv",
        siteBrief: "View",
        sameTopic: "Charts on the Same Topic",
        copy: "Copy Link",
        cite: "Copy Citation",
        cited: (n: number, missing: number) =>
            (n > 1 ? `Copied BibTeX for ${n} papers` : "BibTeX copied") +
            (missing ? `. No authors found for ${missing} more` : ""),
        citing: "Asking arXiv for the authors and year…",
        stopCiting: "Stop Waiting",
        citeMissing:
            "arXiv didn’t give the authors and year. Try again in a while.",
        copyFailed: "Couldn’t write to the clipboard. Try again.",
        support: (n: number) => (n > 1 ? `Based on these ${n}` : "Based on"),
        views: (n: number) => plural(n, "view", "views"),
        likes: (n: number) => plural(n, "like", "likes"),
        stars: (n: number) => plural(n, "star", "stars"),

        broken: "The quick look for this paper couldn’t be shown",
        side: "First page",
        zh: "Translation",
        en: "Original",
        numbers: "Key numbers",
        figure: (label: string) => (label ? `Figure ${label}` : "Figure"),
        authors: (names: string[], all: boolean) =>
            names.join(", ") + (all ? "" : " et al."),
        guide: {
            originalProblem: "The problem",
            solution: "The approach",
            results: "What came of it",
        },
        guideFrom: "Guide from alphaXiv",
        guideForeign: "alphaXiv has this guide only in Chinese so far.",
    },
);

/** 「2025年1月」；只有年份时写年份 */
export function published(date: string): string {
    const [, year, month] = /^(\d{4})(?:-(\d{2}))?/.exec(date) ?? [];
    if (!month) return year ?? "";
    return new Date(Number(year), Number(month) - 1).toLocaleDateString(
        currentLang() === "zh" ? "zh-CN" : "en",
        { year: "numeric", month: "long" },
    );
}
