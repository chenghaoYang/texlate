// 书架上的一项：一篇论文连同它的几个译本，以及由此得出的状态、题目与年份。

import type { LibraryPaper, TaskSnapshot } from "../api/client";
import { isTerminal } from "../api/client";
import { currentLang } from "../i18n";
import { canRead, groupPapers, paperLabel } from "../library";
import { isDocKind } from "../taskFiles";

export interface Entry {
    /** 最早那个译本的任务 ID。译完、另译之后都不变 */
    id: string;
    /** 代表这篇的译本：最近读过的，没读过取最新的 */
    task: TaskSnapshot;
    editions: TaskSnapshot[];
    paper?: LibraryPaper;
}

/** file 是只有下载、没有对照阅读的文档，如 Word 与 EPUB */
export type State =
    "active" | "failed" | "file" | "unread" | "reading" | "finished";

/** 单独一次翻译，不与同一篇的其他译本放在一起，如正在译和没有译成的 */
export const entryOf = (task: TaskSnapshot, paper?: LibraryPaper): Entry => ({
    id: task.task_id,
    task,
    editions: [task],
    paper,
});

export function entriesOf(
    tasks: readonly TaskSnapshot[],
    paperOf: (taskId: string) => LibraryPaper | undefined,
): Entry[] {
    return [...groupPapers(tasks).values()].map((editions) => {
        const first = editions.reduce((a, b) =>
            b.created_at < a.created_at ? b : a,
        );
        const [task] = [...editions].sort(
            (a, b) =>
                (b.last_read_at ?? 0) - (a.last_read_at ?? 0) ||
                b.created_at - a.created_at,
        );
        return {
            id: first.task_id,
            task,
            editions,
            paper: paperOf(task.task_id),
        };
    });
}

export function stateOf({ task, paper }: Entry): State {
    if (!isTerminal(task.status)) return "active";
    if (isDocKind(task.kind) && /^(done|partial)$/.test(task.status))
        return "file";
    if (!canRead(task)) return "failed";
    if (paper?.finished) return "finished";
    return paper?.place ? "reading" : "unread";
}

/** 界面语言的题目；中文界面有译名就用译名 */
export const titleOf = ({ task, paper }: Entry): string =>
    (currentLang() === "zh" && paper?.title_zh) || paperLabel(task);

/** 与题目不同的英文原题，没有就为空 */
export const originalOf = (entry: Entry): string =>
    entry.task.title && titleOf(entry) !== entry.task.title
        ? entry.task.title
        : "";

const ENGINES: Record<string, string> = {
    "hjfy-pdflatex": "pdfLaTeX",
    xelatex: "XeLaTeX",
    babeldoc: "BabelDOC",
    html: "HTML",
};
/** 排版引擎写给人看的名字，不认识的为空 */
export const engineOf = (task: TaskSnapshot): string =>
    ENGINES[task.published_engine ?? ""] ?? "";

/** 新式 arXiv 编号自带投稿年月，如 2612.35428 是 2026 年 12 月 */
export function publishedOf(task: TaskSnapshot): string {
    const id = /^(\d{2})(\d{2})\.\d{4,5}/.exec(task.arxiv_id ?? "");
    return id ? `20${id[1]}-${id[2]}` : "";
}
