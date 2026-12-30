// items —— 设置里有哪几类、每类里有哪些项。设置页与命令面板共用这张表。别的页面要指
// 给人看某一项设置时用 settingRoute，设置页会翻到那一类，把那一行亮一下。

import type { IconName } from "../components/Icon";
import { pick } from "../i18n/pick";
import { route, type Route } from "../router";

export const SECTIONS = [
    "general",
    "reading",
    "translation",
    "keyboard",
    "storage",
    "advanced",
    "about",
] as const;
export type Section = (typeof SECTIONS)[number];

const names = pick(
    {
        general: "通用",
        reading: "阅读",
        translation: "翻译",
        keyboard: "键盘",
        storage: "存储",
        advanced: "高级",
        about: "关于",
        scheme: "外观",
        palette: "配色",
        language: "界面语言",
        target: "译文语言",
        assistant: "AI 助手",
        daily: "每天撰写今日",
        notify: "翻译完成时通知",
        paper: "纸张颜色",
        floatbar: "选中文字时显示工具条",
        sentences: "高亮对应的句子",
        glossary: "术语表",
        guidance: "参考论文摘要",
        singleKeys: "单字母快捷键",
        shortcuts: "全部快捷键",
        space: "占用空间",
        downloads: "下载的源文件",
        trash: "最近删除",
        folder: "数据文件夹",
        expiry: "自动删除旧论文",
        model: "翻译模型",
        services: "模型服务",
        engine: "排版引擎",
        concurrency: "同时翻译的段落数",
        version: "版本",
        compilers: "排版工具",
    },
    {
        general: "General",
        reading: "Reading",
        translation: "Translation",
        keyboard: "Keyboard",
        storage: "Storage",
        advanced: "Advanced",
        about: "About",
        scheme: "Appearance",
        palette: "Color Theme",
        language: "Interface Language",
        target: "Translate Into",
        assistant: "AI Assistant",
        daily: "Write Today Every Day",
        notify: "Notify When a Translation Finishes",
        paper: "Paper Color",
        floatbar: "Show Toolbar for Selected Text",
        sentences: "Highlight Matching Sentences",
        glossary: "Glossary",
        guidance: "Use the Abstract as Context",
        singleKeys: "Single-Letter Shortcuts",
        shortcuts: "All Shortcuts",
        space: "Space Used",
        downloads: "Downloaded Sources",
        trash: "Recently Deleted",
        folder: "Data Folder",
        expiry: "Delete Old Papers Automatically",
        model: "Translation Model",
        services: "Model Providers",
        engine: "Typesetting Engine",
        concurrency: "Paragraphs at Once",
        version: "Version",
        compilers: "Typesetting Tools",
    },
);

export type SettingId = Exclude<keyof typeof names, Section>;
export const settingName = (id: keyof typeof names): string => names[id];

export const SECTION_ICONS: Record<Section, IconName> = {
    general: "settings",
    reading: "bookOpen",
    translation: "translate",
    keyboard: "keyboard",
    storage: "archive",
    advanced: "tune",
    about: "info",
};

/** 正在看的一类；地址里没写或不认识时是第一类 */
export const currentSection = (): Section => {
    const now = route();
    const id = now.page === "settings" ? now.section : undefined;
    return SECTIONS.find((section) => section === id) ?? "general";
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
    item("general", "scheme", "theme", "dark mode", "夜间模式", "主题"),
    item("general", "palette", "color", "theme", "主题", "色板"),
    item("general", "language", "language", "中文", "英文", "english"),
    item("general", "target", "target language", "目标语言", "繁体"),
    item("general", "assistant", "agent", "claude", "codex", "本机助手"),
    item("general", "daily", "today", "每日", "自动"),
    item("general", "notify", "notification", "通知", "提醒"),
    item("reading", "paper", "paper color", "背景色", "护眼", "sepia"),
    item("reading", "floatbar", "selection", "划词浮条"),
    item("reading", "sentences", "sentence", "双语对位", "高亮"),
    item("translation", "glossary", "glossary", "术语", "词汇表", "译法"),
    item("translation", "guidance", "context", "上下文", "术语一致"),
    item("keyboard", "singleKeys", "single key", "按键", "误触"),
    item("keyboard", "shortcuts", "shortcuts", "快捷键"),
    item("storage", "space", "disk", "空间", "磁盘"),
    item("storage", "downloads", "cache", "缓存", "清理", "arxiv"),
    item("storage", "trash", "trash", "回收站", "废纸篓", "恢复"),
    item("storage", "folder", "folder", "数据目录", "位置", "finder"),
    item("advanced", "model", "model", "模型", "路由"),
    item("advanced", "services", "api key", "provider", "渠道", "密钥", "接口"),
    item("advanced", "engine", "engine", "xelatex", "编译"),
    item("advanced", "concurrency", "concurrency", "并发", "速度"),
    item("advanced", "compilers", "latex", "babeldoc", "编译环境"),
    item("about", "version", "version", "更新"),
];

/** 某一项设置的地址，链接和按钮都能用 */
export const settingRoute = (id: SettingId): Route => ({
    page: "settings",
    section: SETTING_ITEMS.find((each) => each.id === id)!.section,
    item: id,
});
