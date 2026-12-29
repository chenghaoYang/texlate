import { pick } from "../i18n/pick";

export const sh = pick(
    {
        nav: "主导航",
        explore: "探索",
        library: "文库",
        today: "今日",
        atlas: "星图",
        ask: "提问",
        charts: "榜单",
        papers: "论文库",
        translate: "翻译",
        settings: "设置",
        search: "搜索",
        showSide: "显示侧栏",
        hideSide: "收起侧栏",
        sideWidth: "侧栏宽度",
        translating: (n: number) => `${n} 篇正在翻译`,
        translatingOne: (title: string, stage: string, percent: number) =>
            `${title}，${stage}，已完成 ${percent}%`,
    },
    {
        nav: "Main navigation",
        explore: "Explore",
        library: "Library",
        today: "Today",
        atlas: "Atlas",
        ask: "Ask",
        charts: "Charts",
        papers: "Papers",
        translate: "Translate",
        settings: "Settings",
        search: "Search",
        showSide: "Show Sidebar",
        hideSide: "Hide Sidebar",
        sideWidth: "Sidebar width",
        translating: (n: number) => `Translating ${n} papers`,
        translatingOne: (title: string, stage: string, percent: number) =>
            `${title}, ${stage}, ${percent}% done`,
    },
);
