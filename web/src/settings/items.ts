// items —— 设置里有哪几类、每类里有哪些项。设置页的左栏与命令面板共用这张表。

import type { IconName } from "../components/Icon";
import { pick } from "../i18n/pick";

export const SECTIONS = [
    "appearance",
    "reading",
    "explore",
    "translation",
    "storage",
    "about",
] as const;
export type Section = (typeof SECTIONS)[number];

const names = pick(
    {
        appearance: "外观",
        reading: "阅读",
        explore: "探索",
        translation: "翻译",
        storage: "存储",
        about: "关于",
        scheme: "浅色或深色",
        palette: "界面配色",
        language: "界面语言",
        paper: "纸张颜色",
        floatbar: "划词浮条",
        sentences: "句子对照高亮",
        assistant: "本机助手",
        daily: "每天撰写今日",
        sources: "会读什么",
        channels: "翻译渠道",
        route: "默认模型",
        target: "默认译文语言",
        guidance: "参考上下文",
        glossary: "术语表",
        engine: "排版引擎",
        concurrency: "同时翻译的段落数",
        notify: "翻译完成通知",
        space: "占用空间",
        slim: "清理中间文件",
        retention: "自动清理",
        version: "版本",
        compilers: "编译环境",
    },
    {
        appearance: "Appearance",
        reading: "Reading",
        explore: "Explore",
        translation: "Translation",
        storage: "Storage",
        about: "About",
        scheme: "Light or Dark",
        palette: "Color Theme",
        language: "Interface Language",
        paper: "Paper Color",
        floatbar: "Selection Toolbar",
        sentences: "Matching Sentences",
        assistant: "Assistant on This Mac",
        daily: "Write Today Every Morning",
        sources: "What Explore Reads",
        channels: "Translation Channels",
        route: "Default Model",
        target: "Default Target Language",
        guidance: "Use Surrounding Context",
        glossary: "Glossary",
        engine: "Typesetting Engine",
        concurrency: "Paragraphs at Once",
        notify: "Notify When Finished",
        space: "Space Used",
        slim: "Clean Up Working Files",
        retention: "Automatic Cleanup",
        version: "Version",
        compilers: "Compilers",
    },
);

export type SettingId = Exclude<keyof typeof names, Section>;
export const settingName = (id: keyof typeof names): string => names[id];

export const SECTION_ICONS: Record<Section, IconName> = {
    appearance: "palette",
    reading: "bookOpen",
    explore: "sparkle",
    translation: "translate",
    storage: "folder",
    about: "info",
};

export interface SettingItem {
    id: SettingId;
    section: Section;
    /** 搜索时也认的叫法 */
    aliases: string[];
}

const item = (
    section: Section,
    id: SettingId,
    ...aliases: string[]
): SettingItem => ({ section, id, aliases });

export const SETTING_ITEMS: SettingItem[] = [
    item("appearance", "scheme", "theme", "dark mode", "夜间模式", "主题"),
    item("appearance", "palette", "color", "theme", "主题", "色板"),
    item("appearance", "language", "language", "中文", "英文", "english"),
    item("reading", "paper", "paper color", "背景色", "护眼", "sepia"),
    item("reading", "floatbar", "selection", "选中工具条"),
    item("reading", "sentences", "sentence", "双语对位", "高亮"),
    item("explore", "assistant", "agent", "claude", "codex", "助手"),
    item("explore", "daily", "today", "每日", "自动"),
    item("explore", "sources", "privacy", "隐私", "画像"),
    item("translation", "channels", "channel", "api key", "密钥", "接口"),
    item("translation", "route", "model", "模型", "路由"),
    item("translation", "target", "target language", "目标语言"),
    item("translation", "guidance", "context", "术语一致"),
    item("translation", "glossary", "glossary", "术语", "词汇表"),
    item("translation", "engine", "engine", "xelatex", "编译"),
    item("translation", "concurrency", "concurrency", "并发", "速度"),
    item("translation", "notify", "notification", "通知", "提醒"),
    item("storage", "space", "disk", "数据目录", "空间"),
    item("storage", "slim", "clean", "cache", "清理", "缓存"),
    item("storage", "retention", "retention", "保留", "过期"),
    item("about", "version", "version", "更新"),
    item("about", "compilers", "latex", "babeldoc", "环境"),
];
