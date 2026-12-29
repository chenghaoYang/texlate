// 论文动作的唯一入口：打开、速览、稍后读与推荐反馈。任何页面里的论文都走这里，
// 因此「已保存」状态和撤销行为全站一致。

import { createSignal } from "solid-js";
import { createStore } from "solid-js/store";
import {
    api,
    errText,
    type FeedbackRequest,
    type PaperCard,
} from "../api/client";
import { pick } from "../i18n/pick";
import { navigate } from "../router";
import { toast } from "../stores/toastStore";
import { did } from "../stores/undo";

const s = pick(
    {
        saved: "已加入稍后读",
        unsaved: "已移出稍后读",
        hidden: "不再推荐这篇",
        less: "会少推荐这类论文",
        more: "会多推荐这类论文",
    },
    {
        saved: "Saved for later",
        unsaved: "Removed from saved",
        hidden: "This paper won’t be suggested again",
        less: "You’ll see fewer papers like this",
        more: "You’ll see more papers like this",
    },
);

type Signal = FeedbackRequest["signal"];

const UNDO: Partial<Record<Signal, Signal>> = {
    save: "unsave",
    unsave: "save",
    hide: "unhide",
    less: "more",
    more: "less",
};
const TEXT: Partial<Record<Signal, string>> = {
    save: s.saved,
    unsave: s.unsaved,
    hide: s.hidden,
    less: s.less,
    more: s.more,
};

const [savedList, setSavedList] = createSignal<PaperCard[]>([]);
/** 本次会话内的即时状态，压过列表接口里稍旧的 saved 字段 */
const [marks, setMarks] = createStore<
    Record<string, { saved?: boolean; hidden?: boolean }>
>({});
let loaded = false;

const receive = (papers: PaperCard[]) => {
    setSavedList(papers);
    for (const paper of papers) setMarks(paper.key, { saved: true });
};

/** 读取稍后读列表；同一会话只在首次真正请求 */
export async function loadSaved(force = false): Promise<void> {
    if (loaded && !force) return;
    loaded = true;
    try {
        receive((await api.savedPapers()).papers);
    } catch {
        loaded = false;
    }
}

export const savedPapers = savedList;
export const isSaved = (paper: PaperCard): boolean =>
    marks[paper.key]?.saved ?? paper.saved;
export const isHidden = (paper: PaperCard): boolean =>
    marks[paper.key]?.hidden ?? false;

const apply = (key: string, signal: Signal) => {
    if (signal === "save" || signal === "unsave")
        setMarks(key, { saved: signal === "save" });
    if (signal === "hide" || signal === "unhide")
        setMarks(key, { hidden: signal === "hide" });
};

/** 立即更新界面再写入；失败时还原并说明，成功时给出可撤销的提示 */
export async function react(
    paper: PaperCard,
    signal: Signal,
    quiet = false,
): Promise<void> {
    const back = UNDO[signal];
    apply(paper.key, signal);
    try {
        receive((await api.feedback({ key: paper.key, signal })).papers);
    } catch (cause) {
        if (back) apply(paper.key, back);
        if (signal !== "open") toast.err(errText(cause));
        return;
    }
    const label = TEXT[signal];
    if (quiet || !label || !back) return;
    did({
        label,
        key: `paper:${paper.key}`,
        undo: () => react(paper, back, true),
        redo: () => react(paper, signal, true),
    });
}

export const toggleSaved = (paper: PaperCard): Promise<void> =>
    react(paper, isSaved(paper) ? "unsave" : "save");

export interface Peek {
    paper: PaperCard;
    /** 速览从这个元素的位置展开，关闭时缩回去 */
    origin?: Element | null;
}

export type StepKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";
/** 速览开着时按方向键该换成哪一篇；没有就留在原处 */
export type Step = (key: StepKey) => Peek | undefined;

const [peek, setPeek] = createSignal<Peek & { step?: Step }>();
export { peek };
export const closePeek = (): void => void setPeek(undefined);

/** 速览：库内库外都可以。给出 step 就能用方向键换篇 */
export function peekPaper(
    paper: PaperCard,
    origin?: Element | null,
    step?: Step,
): void {
    setPeek({ paper, origin, step });
}

/** 速览里按下方向键；换了篇返回 true */
export function stepPeek(key: string): boolean {
    const step = peek()?.step;
    const next = /^Arrow(Up|Down|Left|Right)$/.test(key)
        ? step?.(key as StepKey)
        : undefined;
    if (next) setPeek({ ...next, step });
    return !!next;
}

/** 打开论文：库内直接进阅读器，库外先看速览 */
export function openPaper(paper: PaperCard, origin?: Element | null): void {
    void react(paper, "open", true);
    if (paper.task_id) navigate({ page: "reader", taskId: paper.task_id });
    else peekPaper(paper, origin);
}

/** 展示用标题：中文界面优先译名 */
export const titleOf = (paper: PaperCard, zh: boolean): string =>
    (zh && paper.title_zh) || paper.title;

export const byline = (paper: PaperCard): string =>
    [
        paper.authors.length > 1
            ? `${paper.authors[0]} et al.`
            : paper.authors[0],
        paper.published.slice(0, 4),
    ]
        .filter(Boolean)
        .join(" · ");

/** 应用内拖放论文的数据类型；分组、提问框与星图都认它 */
export const PAPER_DRAG = "application/x-texlate-papers";

/** 开始拖动一篇或多篇论文；拖到别的应用时是 arXiv 链接与题目 */
export function dragPapers(e: DragEvent, papers: PaperCard[]): void {
    const data = e.dataTransfer;
    if (!data) return;
    data.effectAllowed = "copyMove";
    data.setData(PAPER_DRAG, JSON.stringify(papers.map((paper) => paper.key)));
    const links = papers.flatMap((paper) =>
        paper.arxiv_id ? [`https://arxiv.org/abs/${paper.arxiv_id}`] : [],
    );
    if (links.length) data.setData("text/uri-list", links.join("\r\n"));
    data.setData("text/plain", papers.map((paper) => paper.title).join("\n"));
}

/** 拖入的论文键；dragover 阶段浏览器不给内容，用 carriesPapers 判断能否放下 */
export function droppedPapers(e: DragEvent): string[] {
    try {
        const keys: unknown = JSON.parse(
            e.dataTransfer?.getData(PAPER_DRAG) || "[]",
        );
        return Array.isArray(keys)
            ? keys.filter((key): key is string => typeof key === "string")
            : [];
    } catch {
        return [];
    }
}

export const carriesPapers = (e: DragEvent): boolean =>
    !!e.dataTransfer?.types.includes(PAPER_DRAG);
