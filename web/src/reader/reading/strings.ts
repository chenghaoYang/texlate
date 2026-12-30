import { pick } from "../../i18n/pick";

export const rd = pick(
    {
        appendix: "附录",
        authorsMore: (n: number) => `等 ${n} 人`,
        contents: "目录",
        progress: (n: number) => `已读 ${n}%`,
        loading: "正在排版…",
        /** 整篇没有排出来：没有源码、没有取到、取到了却出错 */
        noSource: "这篇论文没有 LaTeX 源码",
        noSourceHint: "重新排版要用源码，这一篇只有 PDF。双语 PDF 照常可以看。",
        unreachable: "没有取到重排稿",
        unreachableHint: "TeXlate 服务没有回应，连上之后会自动再取。",
        failed: "这篇论文没能排出来",
        failedHint: "重新排版时出了错。双语对照照常可以看。",
        again: "再试一次",
        toSplit: "看双语对照",
        /** 只有一段没有排出来 */
        lost: "这一段没能排出来",
        toOriginal: "看原文",
    },
    {
        appendix: "Appendix",
        authorsMore: (n: number) => `and others (${n})`,
        contents: "Contents",
        progress: (n: number) => `${n}% read`,
        loading: "Typesetting…",
        noSource: "This paper has no LaTeX source",
        noSourceHint:
            "Reflowing needs the source, and this one only has a PDF. The bilingual PDF is still available.",
        unreachable: "The reflowed paper couldn’t be loaded",
        unreachableHint:
            "The TeXlate service isn’t answering. The paper loads on its own once it’s back.",
        failed: "This paper couldn’t be typeset",
        failedHint:
            "Something went wrong while reflowing it. You can still read it side by side.",
        again: "Try Again",
        toSplit: "Read Side by Side",
        lost: "This part couldn’t be typeset",
        toOriginal: "See the Original",
    },
);
