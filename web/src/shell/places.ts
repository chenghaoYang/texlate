// places —— 侧栏、「前往」菜单与命令面板共用的一张去处表

import type { IconName } from "../components/Icon";
import type { Route } from "../router";
import { sh } from "./strings";

export interface Place {
    page: Exclude<Route["page"], "reader" | "settings">;
    label: string;
    icon: IconName;
    keys: string;
    /** 另一种语言的名字与常见说法，供搜索 */
    aliases: string[];
}

export const EXPLORE: Place[] = [
    {
        page: "discover",
        label: sh.today,
        icon: "today",
        keys: "⌘1",
        aliases: ["today", "discover", "今日", "发现", "推荐", "首页"],
    },
    {
        page: "atlas",
        label: sh.atlas,
        icon: "atlas",
        keys: "⌘2",
        aliases: ["atlas", "map", "星图", "地图", "关系图"],
    },
    {
        page: "ask",
        label: sh.ask,
        icon: "ask",
        keys: "⌘3",
        aliases: ["ask", "chat", "提问", "问答", "对话"],
    },
    {
        page: "charts",
        label: sh.charts,
        icon: "charts",
        keys: "⌘4",
        aliases: ["charts", "trending", "榜单", "热榜", "排行"],
    },
];

export const SHELVES: Place[] = [
    {
        page: "tasks",
        label: sh.papers,
        icon: "library",
        keys: "⌘5",
        aliases: ["library", "papers", "论文库", "书架", "文库"],
    },
    {
        page: "home",
        label: sh.translate,
        icon: "translate",
        keys: "⌘6",
        aliases: ["translate", "翻译", "导入"],
    },
];
