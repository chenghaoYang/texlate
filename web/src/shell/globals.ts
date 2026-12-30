// globals —— 任何页面都可用的命令：去各页、前后翻、新翻译、外观、侧栏、设置与帮助。

import { currentHistoryIdx, navigate, navSeq, route } from "../router";
import { settingName } from "../settings/items";
import { canRedo, canUndo, redo, undo } from "../stores/undo";
import { PALETTE_IDS, UI_PALETTES } from "../theme/catalog";
import { UI_THEME_IDS, uiPalette, uiTheme } from "../theme/preferences";
import {
    closePalette,
    openPalette,
    palette,
    provideCommands,
    type Command,
} from "../ui/commands";
import { toggleKeyHelp } from "./helpState";
import { askNew } from "./inbox";
import { openNews } from "./news/state";
import { EXPLORE, SHELVES } from "./places";
import { docked, floating, toggleSide } from "./sideState";
import { sh } from "./strings";

/** 浏览器知道后面还有没有页；不支持查询时一律当作有 */
const canGoForward = (): boolean =>
    (window as { navigation?: { canGoForward: boolean } }).navigation
        ?.canGoForward ?? true;

const places = (): Command[] =>
    [...EXPLORE, ...SHELVES].map((place) => ({
        id: `go-${place.page}`,
        label: place.label,
        icon: place.icon,
        keys: place.keys,
        aliases: place.aliases,
        checked: route().page === place.page,
        menu: "go",
        run: () => navigate({ page: place.page }),
    }));

const travel = (): Command[] => {
    // 历史位置不是响应式的，随每次导航重新读
    navSeq();
    return [
        {
            id: "back",
            label: sh.back,
            icon: "arrowLeft",
            keys: "⌘[",
            aliases: ["back", "返回", "上一页"],
            rare: true,
            disabled: currentHistoryIdx() === 0,
            menu: "go",
            run: () => history.back(),
        },
        {
            id: "forward",
            label: sh.forward,
            icon: "arrowRight",
            keys: "⌘]",
            aliases: ["forward", "下一页"],
            rare: true,
            disabled: !canGoForward(),
            menu: "go",
            run: () => history.forward(),
        },
    ];
};

const search = (): Command[] => [
    {
        id: "palette",
        label: sh.searchMenu,
        icon: "search",
        keys: "⌘K",
        menu: "go",
        run: () => (palette() ? closePalette() : openPalette()),
    },
];

const editing = (): Command[] => [
    {
        id: "undo",
        label: sh.undo,
        icon: "undo",
        keys: "⌘Z",
        aliases: ["undo"],
        rare: true,
        holds: true,
        disabled: !canUndo(),
        menu: "edit",
        run: undo,
    },
    {
        id: "redo",
        label: sh.redo,
        icon: "retry",
        keys: "⇧⌘Z",
        aliases: ["redo"],
        rare: true,
        holds: true,
        disabled: !canRedo(),
        menu: "edit",
        run: redo,
    },
];

const schemes = (): Command[] =>
    UI_THEME_IDS.map((id) => ({
        id: `scheme-${id}`,
        label: sh.schemes[id],
        icon: ({ auto: "contrast", light: "sun", dark: "moon" } as const)[id],
        checked: uiTheme.get() === id,
        run: () => uiTheme.set(id),
    }));

const palettes = (): Command[] =>
    PALETTE_IDS.map((id) => ({
        id: `palette-${id}`,
        label: UI_PALETTES[id],
        icon: "palette",
        checked: uiPalette.get() === id,
        run: () => uiPalette.set(id),
    }));

const looks = (): Command[] => [
    {
        id: "sidebar",
        label: docked() || floating() ? sh.hideSide : sh.showSide,
        icon: "sidebar",
        keys: "⌃⌘S",
        aliases: ["sidebar", "边栏"],
        run: toggleSide,
    },
    {
        id: "scheme",
        label: settingName("scheme"),
        icon: "contrast",
        aliases: ["appearance", "dark mode", "夜间", "暗色", "主题"],
        submenu: true,
        children: schemes,
        run: () => {},
    },
    {
        id: "palettes",
        label: settingName("palette"),
        icon: "palette",
        aliases: ["theme", "color", "主题", "色板"],
        submenu: true,
        children: palettes,
        run: () => {},
    },
];

const others = (): Command[] => [
    {
        id: "translate",
        label: sh.translateNew,
        icon: "plus",
        keys: "⌘N",
        aliases: ["new", "translate", "import", "新建", "导入", "上传"],
        menu: "new",
        run: askNew,
    },
    {
        id: "settings",
        label: sh.settingsMenu,
        icon: "settings",
        keys: "⌘,",
        aliases: ["settings", "preferences", "偏好"],
        menu: "app",
        run: () => navigate({ page: "settings" }),
    },
    {
        id: "keys",
        label: sh.keyHelp,
        icon: "keyboard",
        keys: "?",
        aliases: ["shortcuts", "help", "帮助", "键盘"],
        rare: true,
        menu: "help",
        run: toggleKeyHelp,
    },
    {
        id: "news",
        label: sh.news,
        icon: "sparkle",
        aliases: ["what's new", "release notes", "更新"],
        rare: true,
        menu: "help",
        run: openNews,
    },
];

/** 须在应用根部调用一次。每组在菜单里用分隔线隔开，后登记的排在前面 */
export function provideGlobalCommands(): void {
    provideCommands(() => ({
        title: sh.keys.general,
        hints: [{ keys: ["⎋"], label: sh.keys.leave }],
        commands: others(),
    }));
    for (const commands of [looks, editing, search])
        provideCommands(() => ({
            title: sh.keys.general,
            commands: commands(),
        }));
    for (const commands of [travel, places])
        provideCommands(() => ({ title: sh.keys.go, commands: commands() }));
}
