// 论文条目、右键菜单与速览的文案。

import { currentLang } from "../i18n";
import { pick } from "../i18n/pick";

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
        ask: "提问",
        more: "多推荐这类",
        less: "少推荐这类",
        hide: "不再显示",
        copy: "复制链接",
        copied: "已复制链接",
        copyFailed: "没能写入剪贴板，请再试一次",
        support: (n: number) => (n > 1 ? `依据这 ${n} 篇` : "依据这一篇"),

        // 速览
        side: "首页",
        zh: "译文",
        en: "原文",
        numbers: "关键数字",
        figure: (label: string) => (label ? `图 ${label}` : "原图"),
        authors: (names: string[], all: boolean) =>
            names.join("、") + (all ? "" : " 等"),
    },
    {
        open: "Open",
        peek: "Peek",
        space: "Space",
        save: "Save for Later",
        saveBrief: "Save",
        saved: "Saved",
        unsave: "Remove from Saved",
        translate: "Translate",
        ask: "Ask",
        more: "Suggest More Like This",
        less: "Suggest Less Like This",
        hide: "Don’t Show Again",
        copy: "Copy Link",
        copied: "Link copied",
        copyFailed: "Couldn’t write to the clipboard. Try again.",
        support: (n: number) => (n > 1 ? `Based on these ${n}` : "Based on"),

        side: "First page",
        zh: "Translation",
        en: "Original",
        numbers: "Key numbers",
        figure: (label: string) => (label ? `Figure ${label}` : "Figure"),
        authors: (names: string[], all: boolean) =>
            names.join(", ") + (all ? "" : " et al."),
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
