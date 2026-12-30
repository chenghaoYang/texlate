// strings —— 设置页文案。分类与各项的名字在 items.ts，那一份命令面板也用。

import { pick } from "../i18n/pick";

export const s = pick(
    {
        title: "设置",
        nav: "设置分类",
        retry: "重试",
        loadFailed: "没有读到设置，服务可能没有在运行。",
        remote: "现在连接的是远程服务，翻译、助手与存储由它的管理员设置。外观、阅读与键盘仍由你决定。",
        saveFailed: (why: string) => `没有存上：${why}`,
        ignored: (names: string) => `服务不认识这些设置，没有保存：${names}`,
        less: "减少",
        more: "增加",

        // 通用
        languages: "语言",
        languageAuto: "跟随系统",
        targets: {
            "zh-CN": "简体中文",
            "zh-TW": "繁体中文",
            en: "英文",
        },
        targetNote: "新的翻译用这种语言，译好的论文不变。",
        assistantNote: (sealed: boolean) =>
            `精读、提问和今日都由它来写，用的是它自己在这台 Mac 上登录的账号。写的时候会把论文内容、分组名和你的提问交给它${
                sealed
                    ? "，别的文件它读不到。"
                    : "，并且要求它不看别的文件，但还没有核实过它是否照做。"
            }`,
        keepsHistory: "每写一次，它自己的历史里会留一条对话。",
        assistantGone: (name: string) =>
            `现在选的是 ${name}，这台 Mac 上已经没有它了。请选一个装了的。`,
        assistantNone:
            "这台 Mac 上还没有能用的助手。推荐装 Claude Code，在终端里登录一次，再回到这里；下面几个装任何一个都可以。",
        install: (name: string) => `安装 ${name}`,
        tryIt: "试一下",
        tryNote: (name: string) => `让 ${name} 回答一句话，看能不能用`,
        trying: "正在等它回答，最多一分钟…",
        untried: "还没试过",
        works: (seconds: number) => `能用，约 ${seconds} 秒就有回答`,
        tried: (result: string, when: string) => `${result}（${when}试过）`,
        automation: "自动化",
        dailyNote:
            "每天第一次打开今日时写一期，约两三分钟，会用掉一些账号额度。",
        notifyNote: "应用不在前台时发一条系统通知，点它直接打开那篇论文。",
        notifyDenied: "系统设置里关掉了 TeXlate 的通知。",
        notifyBlocked: "浏览器拒绝了这个网页的通知，请在网站设置里改为允许。",
        notifyNever: "这个浏览器不支持通知。",
        openSystem: "打开系统设置",

        // 阅读
        page: "页面",
        paperNote: "只改变论文正文的底色与字色，工具栏和其他页面不变。",
        reading: "阅读时",
        floatbarNote: "复制、翻译、划线、提问都在里面。",
        sentencesNote: "指着一句话时，另一种语言里的同一句也亮起来。",

        // 翻译
        glossaryNote:
            "新开始的翻译优先按这张表来译，已经译好的论文不变。右边留空表示保留原文。",
        source: "原文",
        target: "译法",
        targetOf: (word: string) => `“${word}”的译法`,
        keepOriginal: "保留原文",
        sourcePlaceholder: "例如 world model",
        targetPlaceholder: "例如 世界模型",
        addTerm: "添加",
        removeTerm: (word: string) => `删除“${word}”`,
        termsEmpty:
            "还没有术语。可以一条一条添加，也可以把许多行“原文 = 译法”一起粘贴进来。",
        termAdded: (word: string) => `添加了“${word}”`,
        termsAdded: (n: number) => `添加了 ${n} 条术语`,
        termRemoved: (word: string) => `删除了“${word}”`,
        termChanged: (word: string) => `改了“${word}”`,
        findTerm: "查找术语",
        termsNone: "没有找到这个词。",
        termsMore: (n: number) => `还有 ${n} 条没有列出来，可以用上面的查找。`,
        translating: "翻译时",
        guidanceNote:
            "每段都附上摘要的开头，以及公式和引文是什么。译得更连贯，多用一点模型额度。",

        // 键盘
        singleKeysNote:
            "例如 S 稍后读、E 标为已读。关掉后，不带 ⌘ 的字母和数字不再触发操作；空格、方向键、回车和 Esc 照常。",
        shortcutsNote: "在任何页面按 ? ，只看那一页用得到的。",
        keys: "快捷键",

        // 存储
        usage: "占用空间",
        total: (size: string) => `共 ${size}`,
        measuring: "正在量…",
        usageFailed: (why: string) => `没有量出占用空间：${why}`,
        papers: "论文",
        papersNote: (n: number, spare?: string) =>
            `${n} 篇的译文、PDF 与阅读记录${spare ? `，其中 ${spare} 是译完就用不到的中间文件` : ""}`,
        clearSpare: "清理",
        clearSpareWhat: "清理译完就用不到的中间文件",
        trashNote: (n: number) => `${n} 篇，删除满 30 天后自动清除`,
        trashEmpty: "没有删除的论文",
        downloadsNote: "从 arXiv 下载的原稿，清理后需要时再下载",
        other: "其他",
        otherNote: "数据库、排版工具与日志",
        openTrash: "打开…",
        clear: "清理…",
        clearWhat: "清理下载的源文件",
        clearTitle: "清理下载的源文件？",
        clearText: (size: string) =>
            `能腾出 ${size}。译文和 PDF 都留着；以后重新翻译这些论文时，会从 arXiv 再下载一次。`,
        clearConfirm: "清理",
        cleared: (size: string) => `腾出了 ${size}`,
        location: "位置",
        reveal: "在访达中显示",
        copyPath: "复制路径",
        expiryNote: (rules: string) =>
            `${rules}的论文会被直接删除，不经过“最近删除”。`,
        expiryDays: (n: number) => `完成超过 ${n} 天`,
        expirySize: (n: number) => `总量超过 ${n} GB 时最旧`,

        // 高级
        typesetting: "排版与速度",
        engineAuto: "自动选择",
        engineNote: "自动时按论文的写法来选，一种排不出来就换另一种。",
        concurrencyNote: "越多越快，也越容易碰到模型服务的限速。",

        // 关于
        appVersion: (version: string) => `版本 ${version}`,
        serviceVersion: (version: string) => `服务版本 ${version}`,
        build: (commit: string) => `（${commit}）`,
        tagline: "读懂 AI 论文的地方",
        service: "服务",
        serviceName: "本机服务",
        startedAt: (at: string) => `${at}启动，一直在运行`,
        serviceDown: "没有连上",
        ready: "已就绪",
        missing: "没有安装",
        tools: {
            "hjfy-pdflatex": "排版 LaTeX 论文，首选",
            xelatex: "排版 LaTeX 论文，备用",
            babeldoc: "翻译上传的 PDF",
        } as Record<string, string>,
        toolsMissing: "没有安装的，在终端运行 texlate doctor 可以看到装法。",
    },
    {
        title: "Settings",
        nav: "Settings categories",
        retry: "Try Again",
        loadFailed:
            "Couldn’t read the settings. The service may not be running.",
        remote: "You’re connected to a remote service. Its administrator sets translation, the assistant, and storage. Appearance, reading, and keyboard are still yours.",
        saveFailed: (why: string) => `Couldn’t save: ${why}`,
        ignored: (names: string) =>
            `The service doesn’t recognize these settings: ${names}`,
        less: "Decrease",
        more: "Increase",

        languages: "Language",
        languageAuto: "Match System",
        targets: {
            "zh-CN": "Simplified Chinese",
            "zh-TW": "Traditional Chinese",
            en: "English",
        },
        targetNote:
            "For new translations. Papers you’ve already translated stay as they are.",
        assistantNote: (sealed: boolean) =>
            `It writes deep reads, answers, and Today, using its own sign-in on this Mac. It’s given the paper’s content, your group names, and your questions${
                sealed
                    ? ", and can’t read any other file."
                    : ". It’s told not to look at other files, but whether it complies hasn’t been verified."
            }`,
        keepsHistory:
            "Each time it writes, it leaves a conversation in its own history.",
        assistantGone: (name: string) =>
            `${name} is chosen but no longer on this Mac. Pick one that’s installed.`,
        assistantNone:
            "There’s no assistant on this Mac yet. Install Claude Code, sign in once in Terminal, then come back. Any of these will do.",
        install: (name: string) => `Install ${name}`,
        tryIt: "Try It",
        tryNote: (name: string) =>
            `Ask ${name} one short question to see if it works`,
        trying: "Waiting for an answer, up to a minute…",
        untried: "Not tried yet",
        works: (seconds: number) => `Works, answers in about ${seconds} s`,
        tried: (result: string, when: string) => `${result} (tried ${when})`,
        automation: "Automation",
        dailyNote:
            "Writes an issue the first time you open Today each day. Takes two or three minutes and uses some of your plan.",
        notifyNote:
            "Sends a notification when the app isn’t in front. Click it to open the paper.",
        notifyDenied: "Notifications for TeXlate are off in System Settings.",
        notifyBlocked:
            "The browser blocked notifications for this page. Allow them in its site settings.",
        notifyNever: "This browser doesn’t support notifications.",
        openSystem: "Open System Settings",

        page: "Page",
        paperNote:
            "Changes only the paper’s background and text. Toolbars and other pages stay the same.",
        reading: "While Reading",
        floatbarNote: "Copy, translate, highlight, and ask from there.",
        sentencesNote:
            "Point at a sentence and its counterpart in the other language lights up too.",

        glossaryNote:
            "New translations follow this list first. Papers you’ve already translated stay as they are. Leave the right side empty to keep the original.",
        source: "Original",
        target: "Translation",
        targetOf: (word: string) => `Translation of “${word}”`,
        keepOriginal: "Keep original",
        sourcePlaceholder: "e.g. world model",
        targetPlaceholder: "e.g. 世界模型",
        addTerm: "Add",
        removeTerm: (word: string) => `Delete “${word}”`,
        termsEmpty:
            "No terms yet. Add them one by one, or paste many lines of “original = translation” at once.",
        termAdded: (word: string) => `Added “${word}”`,
        termsAdded: (n: number) => `Added ${n} terms`,
        termRemoved: (word: string) => `Deleted “${word}”`,
        termChanged: (word: string) => `Changed “${word}”`,
        findTerm: "Find a term",
        termsNone: "No matching term.",
        termsMore: (n: number) =>
            `${n} more. Use the search above to find them.`,
        translating: "While Translating",
        guidanceNote:
            "Each passage carries the start of the abstract and notes on its formulas and citations. Reads more smoothly, costs slightly more.",

        singleKeysNote:
            "Such as S for Read Later and E for Read. When off, letters and digits without ⌘ do nothing; Space, arrows, Return, and Esc still work.",
        shortcutsNote:
            "Press ? on any page to see just the ones that work there.",
        keys: "Shortcuts",

        usage: "Space Used",
        total: (size: string) => `${size} in total`,
        measuring: "Measuring…",
        usageFailed: (why: string) => `Couldn’t measure the space used: ${why}`,
        papers: "Papers",
        papersNote: (n: number, spare?: string) =>
            `Translations, PDFs, and reading history for ${n} ${n === 1 ? "paper" : "papers"}${spare ? `, including ${spare} of working files no longer needed` : ""}`,
        clearSpare: "Clean Up",
        clearSpareWhat: "Clean up working files",
        trashNote: (n: number) =>
            `${n} ${n === 1 ? "paper" : "papers"}, erased 30 days after deletion`,
        trashEmpty: "No deleted papers",
        downloadsNote: "Manuscripts from arXiv, downloaded again when needed",
        other: "Other",
        otherNote: "Database, typesetting tools, and logs",
        openTrash: "Open…",
        clear: "Clear…",
        clearWhat: "Clear downloaded sources",
        clearTitle: "Clear downloaded sources?",
        clearText: (size: string) =>
            `This frees up ${size}. Translations and PDFs stay. Translating one of these papers again downloads its source once more.`,
        clearConfirm: "Clear",
        cleared: (size: string) => `Freed up ${size}`,
        location: "Location",
        reveal: "Show in Finder",
        copyPath: "Copy Path",
        expiryNote: (rules: string) =>
            `Papers ${rules} are deleted right away and never reach Recently Deleted.`,
        expiryDays: (n: number) => `finished more than ${n} days ago`,
        expirySize: (n: number) =>
            `that are oldest once the total passes ${n} GB`,

        typesetting: "Typesetting and Speed",
        engineAuto: "Automatic",
        engineNote:
            "Automatic picks one from how the paper is written and tries the other if it fails.",
        concurrencyNote:
            "Higher is faster, and more likely to hit the provider’s rate limits.",

        appVersion: (version: string) => `Version ${version}`,
        serviceVersion: (version: string) => `Service version ${version}`,
        build: (commit: string) => ` (${commit})`,
        tagline: "A place to understand AI papers",
        service: "Service",
        serviceName: "Local Service",
        startedAt: (at: string) => `Running since ${at}`,
        serviceDown: "Not connected",
        ready: "Ready",
        missing: "Not installed",
        tools: {
            "hjfy-pdflatex": "Typesets LaTeX papers, first choice",
            xelatex: "Typesets LaTeX papers, fallback",
            babeldoc: "Translates uploaded PDFs",
        },
        toolsMissing:
            "Run “texlate doctor” in Terminal to see how to install what’s missing.",
    },
);
