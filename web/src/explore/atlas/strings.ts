import { pick } from "../../i18n/pick";

const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
];
const papers = (n: number) => `${n} ${n === 1 ? "paper" : "papers"}`;
/** 日期中间不换行：起止两个写不下时，各占一行 */
const solid = (date: string) => date.replaceAll(" ", "\u00a0");

export const s = pick(
    {
        title: "星图",
        size: (papers: number, isles: number) =>
            `${papers} 篇论文，${isles} 个方向`,
        here: (name: string) => `在「${name}」`,
        count: (n: number) => `${n} 篇`,
        countPapers: (n: number) => `${n} 篇论文`,
        notHere: "这篇论文还不在星图里",

        lens: "排列方式",
        meaning: "相似",
        time: "时间",
        citation: "引用",
        by: {
            meaning: "按相似排列",
            time: "按时间排列",
            citation: "按引用排列",
        },
        /** 图例里的几句话，要紧的在前；放不下时从后面的省起 */
        hint: {
            meaning: [
                "越近越像，不表示引用",
                "越大，被你越多论文引用",
                // 深色界面里密的地方反而亮，不能说越深
                "颜色越浓，论文越密",
            ],
            time: [
                "横向是年月，每行一个方向",
                "越大，被你越多论文引用",
                "论文多的时段画得更宽",
            ],
            citation: ["横向是年月", "越高，被你越多论文引用"],
        },

        kinds: "显示哪些论文",
        library: "论文库里的",
        cited: "库里的论文常引用、但还没收入的",
        candidate: "可能相关的新论文",
        libraryShort: "已在库",
        citedShort: "未收入",
        candidateShort: "新论文",
        /** 图例里挨着符号写 */
        mine: "你的论文",
        absent: "还没收进来",
        citedBy: (n: number) => `你库里有 ${n} 篇引用了它`,
        /** 为零就不说 */
        citedLine: (n: number) => (n ? `被 ${n} 篇引用` : ""),
        citedRow: (from: number, to: number) =>
            !to
                ? "还没被引用"
                : from === to
                  ? `被 ${to} 篇引用`
                  : `被 ${from}–${to} 篇引用`,
        ofKind: (kind: string, n: number) => `${kind} ${n} 篇`,

        year: (y: number) => `${y}`,
        month: (m: number) => `${m + 1} 月`,
        when: (y: number, m: number) => `${y} 年 ${m + 1} 月`,
        within: (y: number, a: number, b: number) =>
            `${y} 年 ${a + 1} 至 ${b + 1} 月`,
        between: (a: string, b: string) => `${solid(a)}至 ${solid(b)}`,
        before: (y: number) => `${y} 年以前`,
        earlier: "更早",
        undated: "日期不详",
        alsoUndated: (n: number) => `另有 ${n} 篇没有日期`,

        search: "在星图里找",
        searchHint: "题目、作者、关键词或方向",
        found: (n: number) => (n ? `找到 ${n} 篇，已在图上点亮` : "没有找到"),
        clear: "清除",

        whole: "看全图",
        zoomIn: "放大",
        zoomOut: "缩小",
        closer: "放大到这里",
        list: "列表",
        map: "地图",
        more: "更多",
        less: "收起",
        close: "关闭",
        panel: "选中的内容",
        backToChosen: "回到选中的论文",

        strip: "每个月的论文数，拖出一段只看这段时间",
        stripFrom: "开始时间",
        stripTo: "结束时间",
        wholeSpan: "全部时间",
        play: "按时间先后播放",
        pause: "停在这里",
        quarters: "近四个季度",
        lead: (name: string, n: number) => `${name} ${n} 篇`,

        read: "继续阅读",
        translate: "翻译并收入",
        save: "稍后读",
        saved: "已保存",
        moveTo: "移到分组",
        authors: (names: string[]) =>
            names.length > 2
                ? `${names[0]} 等 ${names.length} 人`
                : names.join("、"),

        cites: "它引用了",
        citedByIt: "引用了它",
        together: "关系近的",
        noRelations: "星图里还没有和它相连的论文。",
        moreRelations: (n: number) => `另有 ${n} 条较弱的关系没有画出来。`,
        toIt: "引用了它",
        fromIt: "它引用了",
        /** 写在两篇之间的线上 */
        citing: "引用",
        cocited: "常被一起引用",
        similar: "内容相似",
        extends: "在它的基础上",
        contrasts: "和它做法不同",
        applies: "用到了它",

        link: "两篇之间",
        linkSteps: (n: number) => `隔着 ${n} 篇论文连在一起`,
        linkDirect: "直接相连",
        noLink: "在星图里没有路径把这两篇连起来。",
        askLink: "这两篇论文之间有什么联系？",
        askLinkShort: "问问它们的联系",

        askLimit: (n: number) => `一次最多带 ${n} 篇，已留下最有代表性的`,
        addOne: "加入多选",
        dropOne: "移出多选",
        chooseAll: "选中这里的全部论文",

        direction: "方向",
        isleAsk: "问问这个方向",
        isleAskText: (name: string) =>
            `「${name}」这个方向最近在解决什么问题，主要有哪几种做法？`,
        isleList: "论文，代表作在前",
        keywords: "关键词",

        gap: "空白",
        gaps: "空白",
        gapNext: "两个方向相近，却没有一篇把它们连起来。点一下看下一处",
        gapBetween: (a: string, b: string) => `「${a}」与「${b}」之间`,
        gapAsk: "去提问",
        gapQuestion: "值得问的问题",
        gapPapers: "从这几篇看起",

        refresh: "重新计算",
        annotate: (who: string) => `请 ${who} 命名方向、标注关系`,
        working: "正在重画星图",
        drawing: "正在画你的研究地图",
        drawingText: "把内容相近的论文聚成岛，再补上它们常引用的论文。",
        failed: "星图没有画出来",
        retry: "再试一次",
        soon: "等第一篇论文译好",
        soonText: "译好以后，它会自己出现在这张地图上。",
        soonGo: "看看翻译进度",
        bare: "你的研究地图会出现在这里",
        bareText:
            "论文按内容远近聚成一座座岛，常被它们引用的论文也会补进来。论文越多，看得越清楚。",
        addPaper: "添加论文",
        filteredOut: "没有符合条件的论文",

        help: "方向键在论文之间移动，按住 Shift 再按是多选；回车打开，空格速览，0 看全图，斜杠搜索，L 换成列表，Esc 退回一步。",
        /** 快捷键帮助里不是命令的那几行 */
        keys: {
            shiftArrows: "⇧ 方向键",
            shiftClick: "⇧ 点按",
            metaClick: "⌘ 点按",
            shiftDrag: "⇧ 拖动",
            doubleClick: "双击",
            walk: "走到那个方向上最近的论文",
            gather: "把走到的论文也选上",
            toggle: "加选或去掉一篇",
            lasso: "圈选一片论文",
            dive: "打开论文，在空白处是放大",
            back: "退回一步",
        },
        mapLabel: "研究星图",
        paperSpoken: (title: string, isle: string, kind: string, n: number) =>
            `${title}。${isle}，${kind}${n ? `，${n} 条关系` : ""}`,
    },
    {
        title: "Atlas",
        size: (n: number, isles: number) =>
            `${papers(n)}, ${isles} ${isles === 1 ? "field" : "fields"}`,
        here: (name: string) => `In “${name}”`,
        count: papers,
        countPapers: papers,
        notHere: "This paper isn’t on the atlas yet",

        lens: "Arrange by",
        meaning: "Similarity",
        time: "Time",
        citation: "Citations",
        by: {
            meaning: "Arrange by similarity",
            time: "Arrange by time",
            citation: "Arrange by citations",
        },
        hint: {
            meaning: [
                "Closer: more alike, not cited",
                "Bigger: more of yours cite it",
                "Richer color: more papers",
            ],
            time: [
                "One row per field, over time",
                "Bigger: more of yours cite it",
                "Busier months are drawn wider",
            ],
            citation: ["Time runs right", "Higher: more of yours cite it"],
        },

        kinds: "Papers to show",
        library: "In your library",
        cited: "Often cited by your papers, not added yet",
        candidate: "New papers that may fit",
        libraryShort: "In library",
        citedShort: "Not added",
        candidateShort: "New",
        mine: "Yours",
        absent: "Not added",
        citedBy: (n: number) => `Cited by ${papers(n)} in your library`,
        citedLine: (n: number) => (n ? `Cited by ${n}` : ""),
        citedRow: (from: number, to: number) =>
            !to
                ? "Not cited yet"
                : from === to
                  ? `Cited by ${to}`
                  : `Cited by ${from}–${to}`,
        ofKind: (kind: string, n: number) => `${n} ${kind.toLowerCase()}`,

        year: (y: number) => `${y}`,
        month: (m: number) => months[m],
        when: (y: number, m: number) => `${months[m]} ${y}`,
        within: (y: number, a: number, b: number) =>
            `${months[a]} – ${months[b]} ${y}`,
        between: (a: string, b: string) => `${solid(a)} – ${solid(b)}`,
        before: (y: number) => `Before ${y}`,
        earlier: "Earlier",
        undated: "Undated",
        alsoUndated: (n: number) => `${n} more undated`,

        search: "Find in atlas",
        searchHint: "Title, author, keyword or field",
        found: (n: number) =>
            n ? `${papers(n)} found, lit on the map` : "Nothing found",
        clear: "Clear",

        whole: "Whole map",
        zoomIn: "Zoom in",
        zoomOut: "Zoom out",
        closer: "Zoom to this field",
        list: "List",
        map: "Map",
        more: "More",
        less: "Less",
        close: "Close",
        panel: "Selection",
        backToChosen: "Back to the selected paper",

        strip: "Papers per month; drag to show only that period",
        stripFrom: "From",
        stripTo: "To",
        wholeSpan: "All time",
        play: "Play in time order",
        pause: "Stop here",
        quarters: "Last four quarters",
        lead: (name: string, n: number) => `${name} ${n}`,

        read: "Continue reading",
        translate: "Translate and add",
        save: "Save for later",
        saved: "Saved",
        moveTo: "Move to group",
        authors: (names: string[]) =>
            names.length > 2
                ? `${names[0]} and ${names.length - 1} others`
                : names.join(" and "),

        cites: "It cites",
        citedByIt: "Cites it",
        together: "Closely related",
        noRelations: "Nothing on the map is linked to it yet.",
        moreRelations: (n: number) =>
            `${n} weaker ${n === 1 ? "link is" : "links are"} not drawn.`,
        toIt: "Cites it",
        fromIt: "Cited by it",
        citing: "Cites",
        cocited: "Often cited together",
        similar: "Similar content",
        extends: "Builds on it",
        contrasts: "Takes another approach",
        applies: "Uses it",

        link: "Between the two",
        linkSteps: (n: number) => `Connected through ${papers(n)}`,
        linkDirect: "Directly linked",
        noLink: "No path on the map links these two.",
        askLink: "How are these two papers related?",
        askLinkShort: "Ask how they relate",

        askLimit: (n: number) =>
            `Up to ${n} papers at a time; the most representative ones were kept`,
        addOne: "Add to selection",
        dropOne: "Remove from selection",
        chooseAll: "Select every paper here",

        direction: "Field",
        isleAsk: "Ask about this field",
        isleAskText: (name: string) =>
            `What is “${name}” trying to solve lately, and what are the main approaches?`,
        isleList: "Papers, key ones first",
        keywords: "Keywords",

        gap: "Gap",
        gaps: "Gaps",
        gapNext:
            "Two fields close together that no paper connects yet. Click for the next one",
        gapBetween: (a: string, b: string) => `Between “${a}” and “${b}”`,
        gapAsk: "Ask this",
        gapQuestion: "A question worth asking",
        gapPapers: "Start from these",

        refresh: "Recalculate",
        annotate: (who: string) => `Ask ${who} to name fields and links`,
        working: "Redrawing the atlas",
        drawing: "Drawing your research map",
        drawingText:
            "Gathering similar papers into islands, then adding the ones they often cite.",
        failed: "The atlas couldn’t be drawn",
        retry: "Try again",
        soon: "Waiting for your first paper",
        soonText: "It will appear on this map once it’s translated.",
        soonGo: "See the progress",
        bare: "Your research map will appear here",
        bareText:
            "Papers gather into islands by how alike they are, and the papers they often cite are added too. The more you have, the clearer it gets.",
        addPaper: "Add a paper",
        filteredOut: "No papers match",

        help: "Arrow keys move between papers, hold Shift to select several. Return opens, Space is a quick look, 0 shows the whole map, slash searches, L switches to the list, Esc goes back a step.",
        keys: {
            shiftArrows: "⇧ Arrow keys",
            shiftClick: "⇧ Click",
            metaClick: "⌘ Click",
            shiftDrag: "⇧ Drag",
            doubleClick: "Double-click",
            walk: "Go to the nearest paper that way",
            gather: "Select the papers you pass, too",
            toggle: "Add or remove a paper",
            lasso: "Circle a group of papers",
            dive: "Open a paper, or zoom in on empty space",
            back: "Go back a step",
        },
        mapLabel: "Research atlas",
        paperSpoken: (title: string, isle: string, kind: string, n: number) =>
            `${title}. ${isle}, ${kind}${n ? `, ${n} links` : ""}`,
    },
);

export const kindName = {
    library: s.libraryShort,
    cited: s.citedShort,
    candidate: s.candidateShort,
};

/** 图例里挨着符号写的名字，读起来就是一句：实心是你的论文，空心还没收进来 */
export const markName = {
    library: s.mine,
    cited: s.absent,
    candidate: s.candidateShort,
};

/** 哪一年哪一月；不足一个月的零头不算 */
export const monthText = (month: number): string =>
    s.when(Math.floor(month / 12), Math.floor(month) % 12);

/** 起止月份写成一句，同年不重复写年份 */
export function spanText([from, to]: readonly [number, number]): string {
    const [a, b] = [Math.floor(from / 12), Math.floor(to / 12)];
    if (from === to) return monthText(from);
    if (a === b) return s.within(a, from % 12, to % 12);
    return s.between(monthText(from), monthText(to));
}

/** 本机助手的名字，两种语言写法相同 */
const AGENTS: Record<string, string> = {
    claude: "Claude",
    codex: "Codex",
    agy: "Antigravity",
    zcode: "ZCode",
};
export const agentName = (agent: string): string => AGENTS[agent] ?? agent;
