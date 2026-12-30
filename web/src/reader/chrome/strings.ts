// 工具栏、工具条、「…」菜单和它们打开的面板用到的文案。

import { pick } from "../../i18n/pick";

export const s = pick(
    {
        comma: "，",
        back: "返回",
        backTo: (name: string) => `回到《${name}》`,
        views: "视图",
        short: {
            original: "原文",
            translated: "译文",
            split: "对照",
            reading: "重排",
            insight: "精读",
        },
        page: "页码",
        row: "段落",
        of: (total: number) => `共 ${total}`,
        look: "缩放与纸色",
        find: "查找",
        more: "更多",
        editions: (n: number) => `${n} 个译本`,

        // 工具条与抽屉
        tools: "页面工具",
        thumbs: "缩略图",
        outline: "目录",
        annotate: "批注",
        annotateTip: "批注：拖选文字就标亮，随标随存，不会改动 PDF",
        annotateOff: "结束批注",
        bookmarks: "书签",
        attachments: "附件",
        close: "关闭",
        noOutline: "这份 PDF 没有目录",
        noAttachments: "这份 PDF 没有附件",

        // 「…」菜单
        sync: "两栏同步滚动",
        swap: "左右互换",
        references: (n: number) => `参考文献（${n}）`,
        overview: "alphaXiv 导读",
        arxiv: "在 arXiv 打开",
        download: "下载…",
        bib: {
            asWritten: "按文件里的写法导出，没有联网补全",
            complete: "联网补全",
            completing: "正在联网补全，好了会再下载一份",
        },
        annotated: {
            original: "下载带批注的原文",
            translated: "下载带批注的译文",
        },
        share: "分享译文…",
        facts: "译文信息…",
        retry: "再翻译一次",
        keys: "键盘快捷键",

        // 缩放与纸色
        zoom: "缩放",
        smaller: "缩小",
        larger: "放大",
        fits: {
            auto: "自动",
            "page-width": "适合宽度",
            "page-fit": "适合整页",
        },
        paper: "纸色",

        // 译文信息
        about: "译文信息",
        translation: "译文",
        language: "语言",
        model: "模型",
        engine: "排版引擎",
        translatedAt: "翻译时间",
        usage: "用量",
        paragraphs: "段落",
        partly: (total: string, failed: string) =>
            `共 ${total} 段，${failed} 段没有译成`,
        warnings: (n: number) => `排版时的提醒（${n}）`,
        files: "PDF 文件",

        // 没有论文可读，或没有完整译好
        loading: "正在打开论文",
        cantOpen: "没能打开这篇论文",
        reload: "再试一次",
        mocked: "还没有配置密钥，这里是占位的文字，不是译文。",
        key: "API Key",
        toSettings: "去设置填写密钥",
        resume: "接着翻译",
        sending: "正在提交…",
        filesTitle: "译文是单独的文件",
        filesText: "这种文件没有对照阅读，下载后用相应的软件打开。",
        nothing: "还没有可以读的译文",

        // 分享
        shareTitle: "分享译文",
        shareText:
            "打包成一个文件发给别人，对方导入 TeXlate 后不用重新翻译，也不花额度。",
        pack: "打包",
        packing: "正在打包…",
        packed: (size: string) => `已经打好包，${size}`,
        getPack: "下载共享包",
        copyKey: "复制编号",
        copied: "已复制",
        copyFailed: "没能复制，浏览器不让用剪贴板",
    },
    {
        comma: ", ",
        back: "Back",
        backTo: (name: string) => `Back to “${name}”`,
        views: "View",
        short: {
            original: "Original",
            translated: "Translation",
            split: "Side by Side",
            reading: "Reflow",
            insight: "Close Reading",
        },
        page: "Page",
        row: "Paragraph",
        of: (total: number) => `of ${total}`,
        look: "Zoom and Paper",
        find: "Find",
        more: "More",
        editions: (n: number) => `${n} Translations`,

        tools: "Page Tools",
        thumbs: "Thumbnails",
        outline: "Contents",
        annotate: "Highlight",
        annotateTip:
            "Highlight: drag over text. Saved as you go; the PDF itself stays as it is",
        annotateOff: "Stop Highlighting",
        bookmarks: "Bookmarks",
        attachments: "Attachments",
        close: "Close",
        noOutline: "This PDF has no table of contents",
        noAttachments: "This PDF has no attachments",

        sync: "Scroll Both Sides Together",
        swap: "Swap Sides",
        references: (n: number) => `References (${n})`,
        overview: "alphaXiv Overview",
        arxiv: "Open on arXiv",
        download: "Download…",
        bib: {
            asWritten:
                "Exported as written in the file. Nothing was looked up online",
            complete: "Complete Online",
            completing:
                "Completing the entries online. Another copy will download when ready",
        },
        annotated: {
            original: "Download Highlighted Original",
            translated: "Download Highlighted Translation",
        },
        share: "Share Translation…",
        facts: "Translation Info…",
        retry: "Translate Again",
        keys: "Keyboard Shortcuts",

        zoom: "Zoom",
        smaller: "Zoom Out",
        larger: "Zoom In",
        fits: { auto: "Automatic", "page-width": "Width", "page-fit": "Page" },
        paper: "Paper",

        about: "Translation Info",
        translation: "Translation",
        language: "Language",
        model: "Model",
        engine: "Engine",
        translatedAt: "Translated",
        usage: "Usage",
        paragraphs: "Paragraphs",
        partly: (total: string, failed: string) =>
            `${total}, ${failed} not translated`,
        warnings: (n: number) => `Layout Notes (${n})`,
        files: "PDF Files",

        loading: "Opening the paper",
        cantOpen: "This paper couldn’t be opened",
        reload: "Try Again",
        mocked: "No key is set up yet. This is placeholder text, not a translation.",
        key: "API Key",
        toSettings: "Add a Key in Settings",
        resume: "Resume",
        sending: "Sending…",
        filesTitle: "The translation is a separate file",
        filesText:
            "This kind of file has no side-by-side view. Download it and open it in its own app.",
        nothing: "There is no translation to read yet",

        shareTitle: "Share Translation",
        shareText:
            "Pack the translation into one file. Others can import it into TeXlate without translating again.",
        pack: "Pack",
        packing: "Packing…",
        packed: (size: string) => `Packed, ${size}`,
        getPack: "Download Pack",
        copyKey: "Copy ID",
        copied: "Copied",
        copyFailed: "Couldn’t copy: the clipboard isn’t available",
    },
);
