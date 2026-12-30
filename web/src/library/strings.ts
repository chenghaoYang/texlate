// 论文库的文案。

import { currentLang } from "../i18n";
import { pick } from "../i18n/pick";

const few = (n: number, name: string) => (n === 1 ? `《${name}》` : `${n} 篇`);
const some = (n: number, name: string) =>
    n === 1 ? `“${name}”` : `${n} papers`;
const papers = (n: number) => (n === 1 ? "1 paper" : `${n} papers`);
/** 对选中的几篇做一件事；只有其中几篇能做时说清楚是几篇 */
const part = (act: string, n: number, all: number) =>
    n < all ? `${act}其中 ${n} 篇` : n > 1 ? `${act} ${n} 篇` : act;
const partly = (act: string, what: string, n: number, all: number) =>
    n < all
        ? `${act} ${n} of These ${all}`
        : n > 1
          ? `${act} ${n} Translations`
          : `${act} ${what}`;

/** 2026-12 写成「2026年12月」 */
export function month(ym: string): string {
    const [year, at] = ym.split("-").map(Number);
    return new Date(year, at - 1).toLocaleDateString(
        currentLang() === "zh" ? "zh-CN" : "en",
        { year: "numeric", month: "long" },
    );
}

export const s = pick(
    {
        library: "论文库",
        total: (n: number) => `${n} 篇论文`,
        totalReading: (n: number) => `${n} 篇在读`,
        totalActive: (n: number) => `${n} 篇正在翻译`,
        tidying: (n: number) => `第一次打开正在整理，还剩 ${n} 篇`,
        of: "，",

        // 搜索、筛选与外观
        search: "搜索论文库",
        searchIn: (group: string) => `在「${group}」中搜索`,
        searchHint: "题目、摘要、关键词或章节",
        covers: "封面",
        list: "列表",
        asCovers: "显示为封面",
        asList: "显示为列表",
        layout: "显示方式",
        size: "封面大小",
        bigger: "放大封面",
        smaller: "缩小封面",
        sort: "排序方式",
        sorts: {
            added: "最近添加",
            kept: "最近存入",
            read: "最近阅读",
            published: "发表时间",
            title: "题目",
            group: "分组",
        },
        noDate: "时间不详",
        filters: "筛选",
        tags: {
            reading: "在读",
            unread: "未读",
            finished: "已读",
            active: "翻译中",
            failed: "没有译成",
            saved: "稍后读",
            editions: "多个译本",
        },
        more: "更多",

        // 条目
        progress: (n: number) => `读到 ${n}%`,
        page: (n: number) => `第 ${n} 页`,
        pageOf: (n: number, all: number) => `第 ${n} 页，共 ${all} 页`,
        pages: (n: number) => `${n} 页`,
        outside: "未收入",
        fileOnly: "下载阅读",
        partly: "部分译文",
        queued: "排队中",
        translating: (n: number) => (n ? `正在翻译 ${n}%` : "正在翻译"),
        current: "正在看的译本",
        editions: (n: number) => `${n} 个译本`,
        version: (n: number) => `第 ${n} 版`,
        inSection: "命中的章节",
        resume: "继续",
        resumeTitle: "继续阅读",
        justNow: "刚刚",
        actions: (name: string) => `《${name}》的更多操作`,
        cover: (name: string) => `《${name}》`,

        // 分组
        groups: "分组",
        unfiled: "未分组",
        review: "待确认",
        reviewNote: "建议参考论文内容和你的归类记录，收入之后也能改。",
        newGroup: "新建分组",
        newGroupName: "分组名称",
        newGroupWith: (n: number) => `用这 ${n} 篇新建分组…`,
        newGroupMenu: "新建分组…",
        create: "建立",
        taking: (n: number) => `收入 ${n} 篇`,
        save: "完成",
        rename: "改名",
        deleteGroup: "删除分组",
        color: "颜色",
        noGroup: "不分组",
        up: "上移",
        down: "下移",
        hues: {
            255: "蓝",
            45: "橙",
            165: "青",
            85: "黄",
            350: "粉",
            145: "绿",
            295: "紫",
            25: "红",
        },
        moved: (n: number, name: string, group: string) =>
            `${few(n, name)}移到「${group}」`,
        unfiledDone: (n: number, name: string) => `${few(n, name)}移出分组`,
        created: (group: string) => `新建分组「${group}」`,
        createdWith: (n: number, name: string, group: string) =>
            `${few(n, name)}移到新分组「${group}」`,
        renamed: (group: string) => `改名为「${group}」`,
        recolored: (group: string, color: string) =>
            `「${group}」换成${color}色`,
        arranged: "调整分组顺序",
        deleted: (group: string) => `删除分组「${group}」，论文都还在`,
        notInLibrary: "还没有收入论文库的论文不能分组，先翻译它",
        retrying: "分组还没读出来，正在重试",
        notReady: "分组还没读出来，等一下再试",
        retry: "再试一次",

        // 分组建议
        suggest: "可能属于",
        suggestNew: "可以新建分组",
        accept: "收入",
        another: "换一个",
        dismiss: "不用",
        dismissed: "以后不再为它建议分组",
        why: (reason: string) => `依据：${reason}`,

        // 简介
        takeaway: "要点",
        abstract: "摘要",
        original: "英文原文",
        translated: "中文译文",
        keywords: "关键词",
        sections: "章节",
        findSection: "找章节",
        noSection: "没有这样的章节",
        noJump: "这一节没有可以跳转的正文",
        noIndex: "还没有读到摘要和章节。",
        facts: "这次翻译",
        added: "添加",
        lastRead: "上次阅读",
        language: "译文语言",
        model: "模型",
        engine: "排版引擎",
        kind: "来源",
        allEditions: "全部译本",
        enrich: "提炼要点",
        enrichAgain: "重新提炼要点",
        enriching: "正在提炼…",
        enrichTitle: "提炼要点与关键词？",
        enrichWhy: (model: string) =>
            `会把题目、摘要和章节名发给 ${model}，用掉它的少量额度。`,

        // 最近删除与清理
        trash: "最近删除",
        trashMenu: (n: number) => `最近删除（${n}）`,
        trashNote: "删除的论文在这里保留三十天，到期自动清除。",
        trashEmpty: "这里是空的",
        trashEmptyNote: "删除的论文会先放在这里，三十天内都能放回。",
        daysLeft: (n: number) => (n > 0 ? `还剩 ${n} 天` : "今天清除"),
        restore: "放回",
        restoreAll: "全部放回",
        restored: (n: number, name: string) => `${few(n, name)}放回论文库`,
        erase: "立即删除",
        eraseAll: "全部清除",
        eraseTitle: (n: number, name: string) =>
            n === 1 ? `永久删除《${name}》？` : `永久删除这 ${n} 篇？`,
        eraseWhy: "原文、译文和阅读记录都会从这台电脑上删除，不能再找回。",
        cancel: "取消",
        slim: "清理中间文件",
        slimSize: (size: string) => `清理中间文件，约可释放 ${size}`,
        slimDone: (size: string) => `已释放 ${size}，译文都还在`,
        slimNone: "没有可以清理的中间文件",
        removeFailed: (n: number) => `删除没有译成的 ${n} 篇`,

        // 没有内容时
        empty: "论文库还是空的",
        emptyText: "翻译过的论文都会收在这里，随时可以接着读。",
        emptyKept: (n: number) =>
            `存下的 ${n} 篇在「稍后读」里，翻译之后才会收进来。`,
        toKept: "看看稍后读",
        toTranslate: "翻译一篇论文",
        toCharts: "看看榜单",
        emptyGroup: (group: string) => `「${group}」里还没有论文`,
        emptyGroupText: "把论文拖到侧栏的这个分组上，或选中后按 G。",
        emptyUnfiled: "论文都归好类了",
        emptyReview: "没有等你确认的论文",
        toLibrary: "回到论文库",
        noMatch: "没有符合条件的论文",
        notInHere: "论文库里还没有这篇",
        translateId: (id: string) => `翻译 arXiv:${id}`,
        noMatchText: (conditions: string) => `正在看的条件：${conditions}`,
        noMatchQuery: (query: string) => `搜索“${query}”`,
        clearFilters: "清除条件",
        filtersCleared: "清除搜索与筛选",
        searchAll: "在整个论文库里找",
        readFailed: "论文库没有读出来",
        readFailedText: (reason: string) =>
            `${reason}。论文都还在这台电脑上，稍后会自动再读一次。`,

        // 稍后读与已读
        keptDone: (n: number, name: string) => `${few(n, name)}加入稍后读`,
        unkeptDone: (n: number, name: string) => `${few(n, name)}移出稍后读`,
        finishedDone: (n: number, name: string) => `${few(n, name)}标为已读`,
        unfinishedDone: (n: number, name: string) => `${few(n, name)}标为未读`,
    },
    {
        library: "Library",
        total: (n: number) => papers(n),
        totalReading: (n: number) => `${n} in progress`,
        totalActive: (n: number) => `${n} translating`,
        tidying: (n: number) => `getting ready for the first time, ${n} to go`,
        of: ", ",

        search: "Search Library",
        searchIn: (group: string) => `Search “${group}”`,
        searchHint: "Title, abstract, keyword or section",
        covers: "Covers",
        list: "List",
        asCovers: "View as Covers",
        asList: "View as List",
        layout: "Layout",
        size: "Cover Size",
        bigger: "Larger Covers",
        smaller: "Smaller Covers",
        sort: "Sort By",
        sorts: {
            added: "Date Added",
            kept: "Date Saved",
            read: "Last Read",
            published: "Date Published",
            title: "Title",
            group: "Group",
        },
        noDate: "Unknown Date",
        filters: "Filters",
        tags: {
            reading: "Reading",
            unread: "Unread",
            finished: "Finished",
            active: "Translating",
            failed: "Not translated",
            saved: "Saved",
            editions: "Several editions",
        },
        more: "More",

        progress: (n: number) => `${n}% read`,
        page: (n: number) => `Page ${n}`,
        pageOf: (n: number, all: number) => `Page ${n} of ${all}`,
        pages: (n: number) => (n === 1 ? "1 page" : `${n} pages`),
        outside: "Not in Library",
        fileOnly: "Download to read",
        partly: "Partly translated",
        queued: "Waiting",
        translating: (n: number) => (n ? `Translating ${n}%` : "Translating"),
        current: "Current edition",
        editions: (n: number) => `${n} editions`,
        version: (n: number) => `Version ${n}`,
        inSection: "Matching sections",
        resume: "Continue",
        resumeTitle: "Continue Reading",
        justNow: "just now",
        actions: (name: string) => `More actions for “${name}”`,
        cover: (name: string) => name,

        groups: "Groups",
        unfiled: "Ungrouped",
        review: "Suggestions",
        reviewNote:
            "Suggested from what the papers say and how you have grouped others. You can always change it later.",
        newGroup: "New Group",
        newGroupName: "Group name",
        newGroupWith: (n: number) => `New Group with ${n} Papers…`,
        newGroupMenu: "New Group…",
        create: "Create",
        taking: (n: number) => `With ${papers(n)}`,
        save: "Done",
        rename: "Rename",
        deleteGroup: "Delete Group",
        color: "Color",
        noGroup: "No Group",
        up: "Move Up",
        down: "Move Down",
        hues: {
            255: "Blue",
            45: "Orange",
            165: "Teal",
            85: "Yellow",
            350: "Pink",
            145: "Green",
            295: "Purple",
            25: "Red",
        },
        moved: (n: number, name: string, group: string) =>
            `Moved ${some(n, name)} to “${group}”`,
        unfiledDone: (n: number, name: string) =>
            `Removed ${some(n, name)} from its group`,
        created: (group: string) => `Created “${group}”`,
        createdWith: (n: number, name: string, group: string) =>
            `Moved ${some(n, name)} to the new group “${group}”`,
        renamed: (group: string) => `Renamed to “${group}”`,
        recolored: (group: string, color: string) =>
            `“${group}” is now ${color.toLowerCase()}`,
        arranged: "Reordered groups",
        deleted: (group: string) =>
            `Deleted the group “${group}”. Its papers are still here`,
        notInLibrary:
            "Only papers in the library can be grouped. Translate it first",
        retrying: "Couldn’t load the groups. Trying again",
        notReady: "The groups haven’t loaded yet. Try again in a moment",
        retry: "Try Again",

        suggest: "Might belong to",
        suggestNew: "Could start a group",
        accept: "Move",
        another: "Other…",
        dismiss: "Not now",
        dismissed: "No more group suggestions for this paper",
        why: (reason: string) => `Because: ${reason}`,

        takeaway: "Key Point",
        abstract: "Abstract",
        original: "Original",
        translated: "Translation",
        keywords: "Keywords",
        sections: "Sections",
        findSection: "Find a section",
        noSection: "No section like that",
        noJump: "This section has no text to jump to",
        noIndex: "No abstract or sections have been read yet.",
        facts: "This Translation",
        added: "Added",
        lastRead: "Last read",
        language: "Language",
        model: "Model",
        engine: "Typeset with",
        kind: "Source",
        allEditions: "All Editions",
        enrich: "Extract Key Points",
        enrichAgain: "Extract Again",
        enriching: "Extracting…",
        enrichTitle: "Extract key points and keywords?",
        enrichWhy: (model: string) =>
            `The title, abstract and section names are sent to ${model}, which uses a little of its quota.`,

        trash: "Recently Deleted",
        trashMenu: (n: number) => `Recently Deleted (${n})`,
        trashNote:
            "Deleted papers stay here for 30 days, then they are erased.",
        trashEmpty: "Nothing here",
        trashEmptyNote:
            "Deleted papers wait here first. You can put them back for 30 days.",
        daysLeft: (n: number) =>
            n > 1 ? `${n} days left` : n === 1 ? "1 day left" : "Erased today",
        restore: "Put Back",
        restoreAll: "Put All Back",
        restored: (n: number, name: string) =>
            `Put ${some(n, name)} back in the library`,
        erase: "Delete Now",
        eraseAll: "Erase All",
        eraseTitle: (n: number, name: string) =>
            n === 1
                ? `Permanently delete “${name}”?`
                : `Permanently delete these ${n} papers?`,
        eraseWhy:
            "The original, the translation and your reading history are removed from this computer and cannot be recovered.",
        cancel: "Cancel",
        slim: "Clean Up Working Files",
        slimSize: (size: string) => `Clean Up Working Files (${size})`,
        slimDone: (size: string) =>
            `Freed ${size}. All translations are still here`,
        slimNone: "There are no working files to clean up",
        removeFailed: (n: number) =>
            n === 1
                ? "Delete the Paper That Failed"
                : `Delete ${n} Papers That Failed`,

        empty: "Your library is empty",
        emptyText:
            "Every paper you translate is kept here, ready to pick up again.",
        emptyKept: (n: number) =>
            `Papers join the library once they are translated. You have ${papers(n)} saved for later.`,
        toKept: "Show Saved Papers",
        toTranslate: "Translate a Paper",
        toCharts: "See the Charts",
        emptyGroup: (group: string) => `No papers in “${group}” yet`,
        emptyGroupText:
            "Drag papers onto this group in the sidebar, or select them and press G.",
        emptyUnfiled: "Every paper has a group",
        emptyReview: "Nothing left to confirm",
        toLibrary: "Back to Library",
        noMatch: "No matching papers",
        notInHere: "This paper isn’t in the library yet",
        translateId: (id: string) => `Translate arXiv:${id}`,
        noMatchText: (conditions: string) => `Showing only: ${conditions}`,
        noMatchQuery: (query: string) => `search “${query}”`,
        clearFilters: "Clear Filters",
        filtersCleared: "Cleared search and filters",
        searchAll: "Search the Whole Library",
        readFailed: "The library could not be loaded",
        readFailedText: (reason: string) =>
            `${reason}. Your papers are still on this computer. It will be read again shortly.`,

        keptDone: (n: number, name: string) => `Saved ${some(n, name)}`,
        unkeptDone: (n: number, name: string) =>
            `Removed ${some(n, name)} from saved`,
        finishedDone: (n: number, name: string) =>
            `Marked ${some(n, name)} as read`,
        unfinishedDone: (n: number, name: string) =>
            `Marked ${some(n, name)} as unread`,
    },
);

/** 能对论文做的事 */
export const a = pick(
    {
        open: "打开",
        openProgress: "查看进度",
        openReason: "查看原因",
        peek: "速览",
        /** 选中的里面只有几篇还没收进来时，说清楚翻译的是哪几篇 */
        translate: (n: number, all: number) =>
            n < all ? `翻译未收入的 ${n} 篇` : n > 1 ? `翻译 ${n} 篇` : "翻译",
        stop: (n: number, all: number) => part("停止翻译", n, all),
        rerun: (n: number, all: number) => part("接着翻译", n, all),
        rerunWith: "换个排版引擎…",
        keep: "稍后读",
        unkeep: "移出稍后读",
        markRead: "标为已读",
        markUnread: "标为未读",
        moveTo: "移到分组…",
        newGroup: (name: string) => `新建分组「${name}」`,
        insight: (n: number) => (n === 1 ? "AI 精读" : `为 ${n} 篇做 AI 精读`),
        studying: (n: number) => `正在为 ${n} 篇写精读，可以先去做别的`,
        studied: (n: number) => `这 ${n} 篇都已经写好精读`,
        showStudies: "查看",
        compare: (n: number) => `对比这 ${n} 篇`,
        compareQuestion:
            "对比这几篇论文：各自解决什么问题，方法、数据和结果有什么不同，分别适合什么场景？",
        ask: (n: number) => (n === 1 ? "就这篇提问" : `就这 ${n} 篇提问`),
        askShort: "提问",
        compareShort: "对比",
        translateShort: "翻译",
        rerunShort: "接着翻译",
        atlas: "在星图中查看",
        info: "显示简介",
        editions: "切换译本…",
        another: "另译一版…",
        copyLink: (n: number) => (n === 1 ? "复制链接" : `复制 ${n} 个链接`),
        copyCitation: (n: number) =>
            n === 1 ? "复制引用" : `复制 ${n} 篇的引用`,
        copyTitle: "复制题目",
        pdf: "打开译文 PDF",
        reveal: "在访达中显示",
        files: "下载…",
        remove: (n: number) => (n === 1 ? "删除" : `删除 ${n} 篇`),
        removed: (n: number, name: string) => `${few(n, name)}移到「最近删除」`,
        removeEdition: "删除这个译本",
        removedEdition: (name: string) =>
            `《${name}》的一个译本移到「最近删除」`,
        stopFirst: "还在翻译，先停止再删除",
        picked: (n: number) => `已选 ${n} 篇`,
        clear: "取消选中",
        all: "全选",

        // 快捷键帮助里没有对应命令的按法
        walk: "换到旁边一篇",
        extend: "连着选几篇",
        add: "加选或去掉一篇",
        box: "从空白处拖动，框选",
        toggle: "选中或去掉当前这篇",
        orderGroup: "调整分组顺序",
        renameGroup: "给分组改名",
        click: "点按",
        drag: "拖动",
    },
    {
        open: "Open",
        openProgress: "Show Progress",
        openReason: "Show What Happened",
        peek: "Quick Look",
        translate: (n: number, all: number) =>
            n < all
                ? `Translate the ${n} Not in Library`
                : n > 1
                  ? `Translate ${n} Papers`
                  : "Translate",
        stop: (n: number, all: number) => partly("Stop", "Translating", n, all),
        rerun: (n: number, all: number) =>
            partly("Resume", "Translation", n, all),
        rerunWith: "Try Another Engine…",
        keep: "Save for Later",
        unkeep: "Remove from Saved",
        markRead: "Mark as Read",
        markUnread: "Mark as Unread",
        moveTo: "Move to Group…",
        newGroup: (name: string) => `New Group “${name}”`,
        insight: (n: number) =>
            n === 1 ? "AI Close Reading" : `AI Close Reading of ${n} Papers`,
        studying: (n: number) =>
            `Reading ${papers(n)} closely. You can carry on with something else`,
        studied: (n: number) => `All ${n} close readings are ready`,
        showStudies: "Show",
        compare: (n: number) => `Compare These ${n} Papers`,
        compareQuestion:
            "Compare these papers: what does each one solve, how do their methods, data and results differ, and when would you use which?",
        ask: (n: number) =>
            n === 1 ? "Ask About This Paper" : `Ask About These ${n} Papers`,
        askShort: "Ask",
        compareShort: "Compare",
        translateShort: "Translate",
        rerunShort: "Resume",
        atlas: "Show in Atlas",
        info: "Get Info",
        editions: "Switch Edition…",
        another: "Translate Again Separately…",
        copyLink: (n: number) => (n === 1 ? "Copy Link" : `Copy ${n} Links`),
        copyCitation: (n: number) =>
            n === 1 ? "Copy Citation" : `Copy ${n} Citations`,
        copyTitle: "Copy Title",
        pdf: "Open Translated PDF",
        reveal: "Show in Finder",
        files: "Download…",
        remove: (n: number) => (n === 1 ? "Delete" : `Delete ${n} Papers`),
        removed: (n: number, name: string) =>
            `Moved ${some(n, name)} to Recently Deleted`,
        removeEdition: "Delete This Edition",
        removedEdition: (name: string) =>
            `Moved an edition of “${name}” to Recently Deleted`,
        stopFirst: "Still translating. Stop it before deleting",
        picked: (n: number) => `${n} selected`,
        clear: "Deselect",
        all: "Select All",

        walk: "Move to a Neighbor",
        extend: "Extend the Selection",
        add: "Add or Remove One",
        box: "Select with a Box from Empty Space",
        toggle: "Select or Deselect the Current One",
        orderGroup: "Reorder Groups",
        renameGroup: "Rename a Group",
        click: "click",
        drag: "drag",
    },
);
