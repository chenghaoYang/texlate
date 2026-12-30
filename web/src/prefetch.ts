// 提前取阅读器要用的东西：代码趁空取，正文在按下去的那一刻就开始取，松手时多半已经到了。

import { api, type ReaderInfo } from "./api/client";
import { canRead } from "./library";
import { taskStore } from "./stores/tasks";

/** 先取好的正文过了这么久就不算数：论文可能又有了新译稿 */
const FRESH_MS = 30_000;

let readerPrefetched = false;
/** 只留最近按下的那一篇 */
let preloaded:
    { taskId: string; at: number; answer: Promise<ReaderInfo> } | undefined;

/** 阅读器的代码是不是已经在取了；没取成的不算 */
export function isReaderPrefetched(): boolean {
    return readerPrefetched;
}

/** 取阅读器的代码；重复调用只取一次，失败后可以再取 */
export function prefetchReader(): void {
    if (readerPrefetched) return;
    readerPrefetched = true;
    void import("./pages/Reader").catch(() => {
        readerPrefetched = false;
    });
}

const held = (taskId: string) =>
    preloaded?.taskId === taskId && Date.now() - preloaded.at < FRESH_MS
        ? preloaded
        : undefined;

/** 先取一篇的正文信息，等阅读器来拿；没取成就当没有取过 */
export function preloadReaderData(taskId: string): void {
    if (!taskId || held(taskId)) return;
    const mine = { taskId, at: Date.now(), answer: api.reader(taskId) };
    preloaded = mine;
    void mine.answer.catch(() => {
        if (preloaded === mine) preloaded = undefined;
    });
}

/** 先取的那一份是什么时候问的 */
export const preloadedAt = (taskId: string): number | undefined =>
    held(taskId)?.at;

/** 取走先取好的那一份，只能取一次；没有这一篇的为 null */
export function consumePreloadedReader(
    taskId: string,
): Promise<ReaderInfo> | null {
    const mine = held(taskId);
    if (!mine) return null;
    preloaded = undefined;
    return mine.answer;
}

/** 写在打开论文的按钮和链接上。带着修饰键的是在新窗口打开，手指按下多半是要滚动 */
export function warmUp(e: PointerEvent, taskId?: string | null): void {
    if (!taskId || e.button !== 0 || e.pointerType === "touch") return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const task = taskStore.task(taskId);
    if (task && !canRead(task)) return;
    prefetchReader();
    preloadReaderData(taskId);
}
