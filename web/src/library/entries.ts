// 清单上的一项：论文库里的一篇连同它的几个译本，或「稍后读」里还没有收进来的一篇。
// 状态、题目与年份都由此得出。

import type { LibraryPaper, PaperCard, TaskSnapshot } from "../api/client";
import { isTerminal } from "../api/client";
import { arxivVersion } from "../arxivId";
import { titleOf as cardTitle } from "../explore/papers";
import { currentLang } from "../i18n";
import { canRead, groupPapers, paperLabel } from "../library";
import { isDocKind } from "../taskFiles";

export interface Entry {
    /** 最早那个译本的任务 ID。译完、另译之后都不变 */
    id: string;
    /** 代表这篇的译本，见 leading */
    task: TaskSnapshot;
    editions: TaskSnapshot[];
    paper?: LibraryPaper;
}

/** 存进「稍后读」、还没有收进来的论文：没有译本，只有一张名片 */
export interface Outside {
    /** 它在全站的键，见 PaperCard.key */
    id: string;
    card: PaperCard;
    task?: undefined;
    editions?: undefined;
    paper?: undefined;
}
export type Item = Entry | Outside;

/** 其中收进了论文库的那些 */
export const inside = (items: readonly Item[]): Entry[] =>
    items.filter((item): item is Entry => !!item.task);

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

const newest = (tasks: readonly TaskSnapshot[]): TaskSnapshot =>
    tasks.reduce((a, b) => (b.created_at > a.created_at ? b : a));

const versionOf = (task: TaskSnapshot): number => arxivVersion(task.arxiv_id);

/**
 * 打开这一篇时用哪个译本：最近读过的；都没读过时先要译全了的，再取译得最晚的。
 * 几个译本都写明了 arXiv 版本时，取版本最高的，免得后来补译的旧版盖过新版。
 */
export function leading(editions: readonly TaskSnapshot[]): TaskSnapshot {
    const read = Math.max(...editions.map((task) => task.last_read_at ?? 0));
    if (read) return editions.find((task) => task.last_read_at === read)!;
    const whole = editions.filter((task) => task.status === "done");
    const from = whole.length ? whole : editions;
    const latest = newest(from);
    // 没写版本的译的是当时的最新版，比不出高低，只看时间
    if (!versionOf(latest)) return latest;
    const top = Math.max(...from.map(versionOf));
    return newest(from.filter((task) => versionOf(task) === top));
}

export function entriesOf(
    tasks: readonly TaskSnapshot[],
    paperOf: (taskId: string) => LibraryPaper | undefined,
): Entry[] {
    return [...groupPapers(tasks).values()].map((editions) => {
        const first = editions.reduce((a, b) =>
            b.created_at < a.created_at ? b : a,
        );
        const task = leading(editions);
        return {
            id: first.task_id,
            task,
            editions,
            paper: paperOf(task.task_id),
        };
    });
}

/** 还没收进来的没有状态 */
export function stateOf(item: Entry): State;
export function stateOf(item: Item): State | undefined;
export function stateOf({ task, paper }: Item): State | undefined {
    if (!task) return undefined;
    if (!isTerminal(task.status)) return "active";
    if (isDocKind(task.kind) && /^(done|partial)$/.test(task.status))
        return "file";
    if (!canRead(task)) return "failed";
    // 打开看过一眼还不算在读，算不算由服务判断
    const reading = paper?.reading;
    return reading === "reading" || reading === "finished" ? reading : "unread";
}

/** 界面语言的题目；中文界面有译名就用译名 */
export function titleOf(item: Item): string {
    const zh = currentLang() === "zh";
    if (!item.task) return cardTitle(item.card, zh);
    return (zh && item.paper?.title_zh) || paperLabel(item.task);
}

/** 与题目不同的英文原题，没有就为空 */
export function originalOf(item: Item): string {
    const title = item.task ? item.task.title : cardTitle(item.card, false);
    return title && titleOf(item) !== title ? title : "";
}

/** 上传的文件多半没有 */
export const arxivOf = (item: Item): string =>
    (item.task ? item.task.arxiv_id : item.card.arxiv_id) ?? "";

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
/** 发表年月，如 2026-12；不知道时为空 */
export const monthOf = (item: Item): string =>
    item.task ? publishedOf(item.task) : item.card.published.slice(0, 7);
