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
        back: "后退",
        forward: "前进",
        searchMenu: "搜索…",
        translateNew: "翻译新论文",
        undo: "撤销",
        redo: "重做",
        schemes: { auto: "跟随系统", light: "浅色", dark: "深色" },
        settingsMenu: "设置…",
        keyHelp: "键盘快捷键",
        news: "新功能",
        keys: {
            search: "搜索快捷键",
            none: "没有对得上的快捷键",
            close: "关闭",
            reading: "阅读",
            paper: "这篇论文",
            go: "前往",
            general: "通用",
            leave: "收起最上面的一层",
            single: "单字母快捷键",
            singleNote: "关掉后，只按一个字符的快捷键不再响应",
        },
        translating: (n: number) => `${n} 篇正在翻译`,
        translatingOne: (title: string, stage: string, percent: number) =>
            `${title}，${stage}，已完成 ${percent}%`,
        /** 0 表示不知道有几个 */
        dropFiles: (n: number) =>
            n > 1
                ? `松开就翻译这${n}个文件`
                : n
                  ? "松开就翻译这个文件"
                  : "松开就翻译",
        dropSome: (n: number) => `松开就翻译其中${n}个，其余的格式翻译不了`,
        dropNone: "只能翻译 PDF、TeX、Word 和 EPUB",
        /** 从访达交来却读不到的文件，最多写出三个名字 */
        unreadable: (names: string[]) =>
            `读不到“${names.slice(0, 3).join("”“")}”` +
            (names.length > 3 ? `等${names.length}个文件` : "") +
            "。请确认文件已经下载到这台电脑，并且能用别的应用打开。",
        unreachable: "连不上 TeXlate 服务，正在重试…",
        reconnected: "已重新连上",
        updated: "TeXlate 已更新",
        reload: "重新载入",
        broken: {
            title: "这一页出了问题",
            text: "重新载入通常就能恢复。论文和译文都存在这台电脑上，不会受影响。",
            offline: "连不上 TeXlate 服务",
            offlineText: "服务恢复后，这一页会自动打开。",
            updating: "正在换到新版本…",
            home: "回到今日",
            detail: "错误信息",
        },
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
        back: "Back",
        forward: "Forward",
        searchMenu: "Search…",
        translateNew: "Translate a Paper",
        undo: "Undo",
        redo: "Redo",
        schemes: { auto: "Match System", light: "Light", dark: "Dark" },
        settingsMenu: "Settings…",
        keyHelp: "Keyboard Shortcuts",
        news: "What’s New",
        keys: {
            search: "Search shortcuts",
            none: "No matching shortcuts",
            close: "Close",
            reading: "Reading",
            paper: "This Paper",
            go: "Go",
            general: "General",
            leave: "Close the topmost layer",
            single: "Single-key shortcuts",
            singleNote: "When off, shortcuts of a single character do nothing",
        },
        translating: (n: number) => `Translating ${n} papers`,
        translatingOne: (title: string, stage: string, percent: number) =>
            `${title}, ${stage}, ${percent}% done`,
        dropFiles: (n: number) =>
            n > 1 ? `Drop to translate ${n} files` : "Drop to translate",
        dropSome: (n: number) =>
            `Drop to translate ${n} of them. The rest are in other formats`,
        dropNone: "Only PDF, TeX, Word and EPUB can be translated",
        unreadable: (names: string[]) => {
            const shown = names.slice(0, 3).map((name) => `“${name}”`);
            const more = names.length - shown.length;
            return (
                `Can’t read ${shown.join(", ")}` +
                (more > 0 ? ` and ${more} more` : "") +
                ". Make sure the files are downloaded to this Mac and open in other apps."
            );
        },
        unreachable: "Can’t reach the TeXlate service. Trying again…",
        reconnected: "Connected again",
        updated: "TeXlate has been updated",
        reload: "Reload",
        broken: {
            title: "Something went wrong on this page",
            text: "Reloading usually fixes it. Your papers and translations are stored on this computer and are not affected.",
            offline: "Can’t reach the TeXlate service",
            offlineText:
                "This page will open by itself once the service is back.",
            updating: "Switching to the new version…",
            home: "Go to Today",
            detail: "Error details",
        },
    },
);
