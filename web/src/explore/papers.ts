// 论文动作的唯一入口：打开、速览、稍后读与推荐反馈。任何页面里的论文都走这里，
// 因此「已保存」状态和撤销行为全站一致。

import { batch, createMemo, createRoot, createSignal } from "solid-js";
import { createStore, produce } from "solid-js/store";
import {
    api,
    apiErrText,
    type FeedbackRequest,
    isTerminal,
    type PaperCard,
    type SavedPapers,
    type TaskSnapshot,
} from "../api/client";
import { canonArxivKey } from "../arxivId";
import { pick } from "../i18n/pick";
import { canRead } from "../library";
import { navigate } from "../router";
import { createLine } from "../stores/line";
import { taskStore } from "../stores/tasks";
import { toast } from "../stores/toastStore";
import { perform } from "../stores/undo";
import { plainMath } from "../text/plainMath";

const s = pick(
    {
        saved: "已加入稍后读",
        unsaved: "已移出稍后读",
        hidden: "不再推荐这篇",
        less: (topic?: string) =>
            topic ? `以后少推荐“${topic}”` : "以后少推荐这类论文",
        more: (topic?: string) =>
            topic ? `以后多推荐“${topic}”` : "以后多推荐这类论文",
    },
    {
        saved: "Saved for later",
        unsaved: "Removed from saved",
        hidden: "This paper won’t be suggested again",
        less: (topic?: string) =>
            topic
                ? `You’ll see less on “${topic}”`
                : "You’ll see fewer papers like this",
        more: (topic?: string) =>
            topic
                ? `You’ll see more on “${topic}”`
                : "You’ll see more papers like this",
    },
);

type Signal = FeedbackRequest["signal"];

const UNDO: Partial<Record<Signal, Signal>> = {
    save: "unsave",
    unsave: "save",
    hide: "unhide",
    less: "undo",
    more: "undo",
};
const TEXT: Partial<Record<Signal, (paper: PaperCard) => string>> = {
    save: () => s.saved,
    unsave: () => s.unsaved,
    hide: () => s.hidden,
    less: (paper) => s.less(paper.topics[0]),
    more: (paper) => s.more(paper.topics[0]),
};
/** 之后是否从推荐里收起这一篇；没有写的不改变 */
const HIDES: Partial<Record<Signal, boolean>> = {
    hide: true,
    less: true,
    unhide: false,
    more: false,
    undo: false,
};

/** 稍后读列表；还没读到过时为空 */
const [savedList, setSavedList] = createSignal<PaperCard[]>();
/** 本次会话内的即时状态，压过名片上稍旧的 saved 字段 */
const [marks, setMarks] = createStore<
    Record<string, { saved?: boolean; hidden?: boolean }>
>({});

/** 每次改动加一；只有它没变时才采用服务端的答复，免得旧答复盖住后来的改动 */
let edits = 0;
/** 读写排成一队，依次发送 */
const line = createLine();
/** 服务端最近一次答复的列表，界面可能走在它前面 */
let stored: PaperCard[] | undefined;
/** 收没收起不在列表里，读不回来：记下每篇最后一次改动的编号，和已经存上的结果 */
const folds = new Map<string, { at: number; stored: boolean }>();

/** 认得出是哪一篇，这两样就够了 */
export type Named = Pick<PaperCard, "key" | "arxiv_id">;

/** 收入论文库以后键会变，arXiv 编号不变；两个名下都记，换个键也认得出是同一篇 */
function names({ key, arxiv_id }: Named): string[] {
    const id = canonArxivKey(arxiv_id);
    return id && key !== `arxiv:${id}` ? [key, `arxiv:${id}`] : [key];
}

/** 界面回到服务端的样子：列表里没有的就是没保存 */
const settle = () =>
    batch(() => {
        const kept = stored && new Set(stored.flatMap(names));
        setSavedList(stored);
        setMarks(
            produce((draft) => {
                for (const key of new Set([
                    ...Object.keys(draft),
                    ...(kept ?? []),
                ]))
                    draft[key] = { ...draft[key], saved: kept?.has(key) };
            }),
        );
    });

/** 排队发一次请求；等待期间没有新的改动才采用答复 */
async function sync(call: () => Promise<SavedPapers>): Promise<void> {
    const at = edits;
    stored = (await line(call)).papers;
    if (at === edits) settle();
}

let reading: Promise<void> | undefined;
/** 读取稍后读列表；同一会话只在首次真正请求 */
export function loadSaved(force = false): Promise<void> {
    if (force || !reading)
        reading = sync(api.savedPapers).catch(() => {
            reading = undefined;
        });
    return reading;
}

export const savedPapers = (): PaperCard[] => savedList() ?? [];
const listed = createRoot(() =>
    createMemo(
        () =>
            new Map(
                savedPapers().flatMap((paper) =>
                    names(paper).map((name) => [name, paper] as const),
                ),
            ),
    ),
);
/** 这篇在稍后读里的那张名片。它可能是收入论文库之前存的，键不一样 */
export const savedCard = (paper: Named): PaperCard | undefined =>
    names(paper)
        .map((name) => listed().get(name))
        .find(Boolean);

export function isSaved(paper: Named & Partial<PaperCard>): boolean {
    const known = names(paper).flatMap((name) => marks[name]?.saved ?? []);
    return known.length ? known.includes(true) : !savedList() && !!paper.saved;
}
export const isHidden = (paper: PaperCard): boolean =>
    marks[paper.key]?.hidden ?? false;

/** 存入的排到最前，移出的拿掉。清单还没读到过时不动它，否则这几篇会被当成全部 */
function relist(papers: readonly PaperCard[], saved: boolean): void {
    const moved = new Set(papers.flatMap(names));
    for (const name of moved) setMarks(name, { saved });
    setSavedList(
        (list) =>
            list && [
                ...(saved ? papers : []),
                ...list.filter(
                    (paper) => !names(paper).some((name) => moved.has(name)),
                ),
            ],
    );
}

/**
 * 先改界面再写入；没写成时还原并抛出原因。连着发几次时按先后写入，几篇一起时界面
 * 只重画一次，写入也只有一次。
 */
export async function send(
    papers: readonly PaperCard[],
    signal: Signal,
): Promise<void> {
    const keys = papers.map(({ key }) => key);
    const at = ++edits;
    const hidden = HIDES[signal];
    batch(() => {
        if (signal === "save" || signal === "unsave")
            relist(papers, signal === "save");
        if (hidden === undefined) return;
        for (const key of keys) {
            folds.set(key, { at, stored: folds.get(key)?.stored ?? false });
            setMarks(key, { hidden });
        }
    });
    try {
        await sync(() =>
            api.feedback(
                keys.length > 1 ? { keys, signal } : { key: keys[0], signal },
            ),
        );
        if (hidden !== undefined)
            for (const key of keys) folds.get(key)!.stored = hidden;
    } catch (cause) {
        batch(() => {
            for (const key of keys) {
                const fold = folds.get(key);
                if (hidden !== undefined && fold?.at === at)
                    setMarks(key, { hidden: fold.stored });
            }
            // 后面还有改动在排队时，由最后一次来还原
            if (at === edits) settle();
        });
        void loadSaved(true);
        throw cause;
    }
}

/** 记下反馈并给出可撤销的提示；没写成时说明原因 */
export async function react(
    paper: PaperCard,
    signal: Signal,
    quiet = false,
): Promise<void> {
    const back = UNDO[signal];
    const label = TEXT[signal]?.(paper);
    if (label && back && !quiet) {
        await perform({
            label,
            key: `paper:${paper.key}`,
            merge: `paper:${paper.key}`,
            queued: true,
            undo: () => send([paper], back),
            redo: () => send([paper], signal),
        });
        return;
    }
    try {
        await send([paper], signal);
    } catch (cause) {
        if (signal !== "open") toast.err(apiErrText(cause));
    }
}

/** 移出时用清单里那张名片的键 */
export const toggleSaved = (paper: PaperCard): Promise<void> =>
    isSaved(paper)
        ? react(savedCard(paper) ?? paper, "unsave")
        : react(paper, "save");

export interface Peek {
    paper: PaperCard;
    /** 速览从这个元素的位置展开，关闭时缩回去 */
    origin?: Element | null;
}

export type StepKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";
export interface Step {
    /** 速览开着时按方向键该换成哪一篇；没有就留在原处 */
    (key: StepKey): Peek | undefined;
    /** 从现在这篇往四周走会遇到谁，只看不走；速览据此提前取好它们的内容 */
    near?(): PaperCard[];
}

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

/** 能直接读的译本。名片做好以后才译完的，也按编号找得到 */
export function readableTask(paper: PaperCard): string | null {
    if (paper.task_id) return paper.task_id;
    const row = taskStore.taskByArxiv(paper.arxiv_id);
    return row && canRead(row) ? row.task_id : null;
}

/** 正在进行的那次翻译 */
export function runningTask(paper: PaperCard): TaskSnapshot | undefined {
    const row = taskStore.taskByArxiv(paper.arxiv_id);
    return row && !isTerminal(row.status) ? row : undefined;
}

/** 只在 alphaXiv 发布的文章。没有 arXiv 编号，不能翻译、保存和提问，只能去原页看 */
export const onlyOnAlphaxiv = (paper: PaperCard): boolean =>
    !paper.arxiv_id && !paper.task_id;

/** 论文在 alphaXiv 上的页面；上传的文件没有 */
export function alphaxivOf({ arxiv_id, key }: PaperCard): string {
    const id = arxiv_id || /^alphaxiv:(.+)$/.exec(key)?.[1];
    return id ? `https://www.alphaxiv.org/abs/${encodeURI(id)}` : "";
}

/** 论文的原页，多半在 arXiv 上 */
export const linkOf = (paper: PaperCard): string =>
    paper.arxiv_id
        ? `https://arxiv.org/abs/${paper.arxiv_id}`
        : alphaxivOf(paper);

/** 去翻译页，这篇已经摆好；正在译时去看进度 */
export function translatePaper(paper: PaperCard): void {
    const taskId = runningTask(paper)?.task_id;
    navigate(
        taskId
            ? { page: "reader", taskId }
            : { page: "home", arxivId: paper.arxiv_id },
    );
}

/** 打开论文：库内直接进阅读器，库外先看速览 */
export function openPaper(
    paper: PaperCard,
    origin?: Element | null,
    step?: Step,
): void {
    if (!onlyOnAlphaxiv(paper)) void react(paper, "open", true);
    const taskId = readableTask(paper);
    if (taskId) navigate({ page: "reader", taskId });
    else peekPaper(paper, origin, step);
}

/** 展示用标题：中文界面优先译名 */
export const titleOf = (paper: PaperCard, zh: boolean): string =>
    plainMath((zh && paper.title_zh) || paper.title);

/** 放不下整个题目时怎么叫它：有名字用名字，没有时是题目里能单独看懂的一截 */
export const shortOf = (paper: PaperCard, zh: boolean): string =>
    plainMath(zh ? paper.short_zh : paper.short);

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

/** 开始拖动一篇或多篇论文；拖到别的应用时是原页的链接与题目 */
export function dragPapers(e: DragEvent, papers: PaperCard[]): void {
    const data = e.dataTransfer;
    if (!data) return;
    data.effectAllowed = "copyMove";
    const keys = papers.flatMap((paper) =>
        onlyOnAlphaxiv(paper) ? [] : [paper.key],
    );
    if (keys.length) data.setData(PAPER_DRAG, JSON.stringify(keys));
    const links = papers.flatMap((paper) => linkOf(paper) || []);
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
