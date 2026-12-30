import {
    isFailed,
    type TaskRow,
    type TaskSnapshot,
    type TaskStage,
    type TaskStatus,
} from "./api/client";
import { canonArxivKey, parseArxivId } from "./arxivId";
import type { TaskLive } from "./stores/liveFrames";
import { isDocKind } from "./taskFiles";

/** 列表只取后端的交付标志。详情和实时完成事件带有实际文件清单。 */
export function canRead(task: TaskRow): boolean {
    if (isDocKind(task.kind)) return false;
    if (task.readable != null) return task.readable;
    const files = "artifacts" in task ? task.artifacts : undefined;
    if (files && Object.keys(files).length)
        return !!(files.dual_json && (files.zh_pdf || files.zh_html));
    return task.status === "done" || task.status === "partial";
}

export type RefPhase = "idle" | "queued" | "running" | "done" | "failed";
/** 显示用的阶段，多一种“等着填密钥”：它不在译，也不算失败 */
export type RefChipPhase = RefPhase | "needsAuth";

/** 正文里引用的一篇论文，译到哪了 */
export interface RefView {
    phase: RefChipPhase;
    /** 0–100 */
    pct: number;
    taskId: string | undefined;
    status: TaskStatus | undefined;
    queuePos: number | undefined;
    /** 没译成的段落数；能读的译文里也可能有几段没译成 */
    failedChunks: number;
    /** 进行到哪一步，用来分辨是在翻译还是在排版 */
    stage: TaskStage | undefined;
}

/** 有实时进度就用实时的，没有时用列表里的快照 */
export function refViewOf(
    row: TaskSnapshot | undefined,
    live?: TaskLive | undefined,
): RefView {
    if (!row) {
        return {
            phase: "idle",
            pct: 0,
            taskId: undefined,
            status: undefined,
            queuePos: undefined,
            failedChunks: 0,
            stage: undefined,
        };
    }
    const st = row.status;
    const stage = live?.stage?.stage ?? row.stage ?? undefined;
    const failedChunks =
        live?.chunk?.failed ??
        live?.done?.stats?.chunks_failed ??
        row.counters?.failed ??
        0;
    const base = {
        taskId: row.task_id,
        status: st,
        queuePos: st === "queued" ? row.queue_position : undefined,
        failedChunks,
        stage,
    };
    if (st === "queued") return { ...base, phase: "queued", pct: 0 };
    if (canRead(row)) return { ...base, phase: "done", pct: 100 };
    if (st === "needs_auth") return { ...base, phase: "needsAuth", pct: 0 };
    if (isFailed(st))
        return { ...base, phase: "failed", pct: row.progress ?? 0 };
    return { ...base, phase: "running", pct: row.progress ?? 0 };
}

export const paperLabel = (task: TaskSnapshot) =>
    task.title || task.arxiv_id || task.source_name || task.task_id;

// 同一术语在不同译文里有两种常见译名，检索时统一，显示仍保留原文。
export const searchText = (text: string) =>
    text.toLowerCase().replaceAll("投机解码", "推测解码");

/**
 * 搜索框里的文字拆成词。贴进来的是编号或链接时换成库里的写法，版本号也去掉：
 * 同一篇的几个版本放在一起，搜哪一版都该找到它。
 */
export function searchWords(query: string): string[] {
    const text = searchText(query).trim();
    const id = parseArxivId(text);
    if (id) return [canonArxivKey(id)];
    return text
        .replace(
            /^(?:arxiv:\s*|https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\/)/,
            "",
        )
        .replace(/\.pdf(?:[?#].*)?$/, "")
        .split(/\s+/)
        .filter(Boolean);
}

/** 一次翻译里能搜到的文字，已经统一成搜索用的写法 */
export const taskText = (task: TaskSnapshot, extra = ""): string =>
    searchText(
        [
            task.title,
            task.arxiv_id,
            // 旧式编号存的可能带细分类（math.GT/0309136），搜索时用的是不带的
            canonArxivKey(task.arxiv_id),
            task.task_id,
            task.source_name,
            task.model,
            task.published_engine,
            extra,
        ].join(" "),
    );

/** 每个词都要出现。「模型 4」中的独立数字不能命中编号中的 40、14 等片段 */
export const hasWords = (text: string, words: readonly string[]): boolean =>
    words.every((word) =>
        words.length > 1 && /^\d+$/.test(word)
            ? text.split(/\D+/).includes(word)
            : text.includes(word),
    );

/** 只有能直接阅读且具有 arXiv 标识的记录共用一张卡。运行中、失败和上传任务各自留行。 */
export function groupPapers(rows: readonly TaskSnapshot[]) {
    const groups = new Map<string, TaskSnapshot[]>();
    for (const row of rows) {
        const key = canRead(row) && canonArxivKey(row.arxiv_id);
        const id = key ? "paper:" + key : "task:" + row.task_id;
        const group = groups.get(id);
        if (group) group.push(row);
        else groups.set(id, [row]);
    }
    return groups;
}
