// 高亮的存取。标一处马上存一处；没存进去的留在这里，服务恢复后接着存，离开这篇论文也
// 不丢。只有真的还没存进去时，关窗口才问一声。

import { createEffect, createRoot, on } from "solid-js";
import { api, ApiError, type Highlight } from "../../api/client";
import { reachable } from "../../api/reach";
import { toast } from "../../stores/toastStore";
import type { HighlightShelf } from "../pdf/pdfHighlights";
import { h } from "../pdf/strings";

interface Shelf extends HighlightShelf {
    taskId: string;
    /** 还没存进去的有几处 */
    unsaved(): number;
    send(leaving?: boolean): Promise<void>;
}

const KEY = "highlights";
/** 没取到时隔这么久再取 */
const AGAIN_AFTER = 1000;

/** 有东西没存完的，离开那篇论文以后也留着 */
const unfinished = new Set<Shelf>();

const unsaved = () =>
    [...unfinished].reduce((sum, shelf) => sum + shelf.unsaved(), 0);
const sendAll = (leaving?: boolean) => {
    for (const shelf of unfinished) void shelf.send(leaving);
};

/** 正说着「没存下来」的那一条 */
let said: number | undefined;
function report(): void {
    const left = unsaved();
    if (left) {
        said = toast.err(h.unsaved(left), {
            key: KEY,
            ttl: Infinity,
            action: { label: h.saveAgain, onClick: () => sendAll() },
        });
    } else if (said !== undefined) {
        toast.dismiss(said);
        said = undefined;
        toast.ok(h.saved);
    }
}

/** 换了一版译文之后，有几处找不到原来的字 */
export const sayLost = (count: number) =>
    toast.err(h.lost(count), { key: `${KEY}:lost` });

const reached = () =>
    new Promise<void>((resolve) =>
        createRoot((dispose) =>
            createEffect(() => {
                if (!reachable()) return;
                dispose();
                resolve();
            }),
        ),
    );

/** 取不到就等到取得到为止；服务答了话却给不出来的，由用户决定再取 */
async function fetchSaved(taskId: string): Promise<Highlight[]> {
    for (;;) {
        await reached();
        try {
            return (await api.highlights(taskId)).highlights;
        } catch (error) {
            if (!(error instanceof ApiError)) {
                await new Promise((next) => setTimeout(next, AGAIN_AFTER));
                continue;
            }
            if (error.status === 404) return []; // 论文已经删掉
            await new Promise<void>((again) =>
                toast.err(h.unread, {
                    key: `${KEY}:read`,
                    ttl: Infinity,
                    action: { label: h.readAgain, onClick: again },
                }),
            );
        }
    }
}

function createShelf(taskId: string): Shelf {
    /** 打开以来的全部改动，`null` 是删掉的。译文换了一版、重新读的时候还要用 */
    const edits = new Map<string, Highlight | null>();
    /** 其中还没存进去的 */
    const waiting = new Set<string>();
    let sending = false;
    let saved: Promise<Highlight[]> | undefined;

    const post = async (keepalive?: boolean) => {
        const batch = [...waiting].map((id) => [id, edits.get(id)] as const);
        const put = batch.flatMap(([, mark]) => mark ?? []);
        const drop = batch.flatMap(([id, mark]) => (mark ? [] : id));
        try {
            await api.saveHighlights(taskId, { put, drop }, { keepalive });
        } catch (error) {
            const gone = error instanceof ApiError && error.status === 404;
            if (!gone) throw error; // 论文删掉了，就没有地方可存
        }
        // 存的时候又改过的，还要再存一次
        for (const [id, mark] of batch)
            if (edits.get(id) === mark) waiting.delete(id);
    };

    const shelf: Shelf = {
        taskId,
        unsaved: () => waiting.size,
        async read() {
            const list = await (saved ??= fetchSaved(taskId));
            const now = new Map(list.map((mark) => [mark.id, mark]));
            for (const [id, mark] of edits) {
                if (mark) now.set(id, mark);
                else now.delete(id);
            }
            return [...now.values()];
        },
        change(put, drop = []) {
            for (const mark of put) edits.set(mark.id, mark);
            for (const id of drop) edits.set(id, null);
            for (const id of [...put.map((mark) => mark.id), ...drop])
                waiting.add(id);
            unfinished.add(shelf);
            void shelf.send();
        },
        async send(leaving) {
            // 页面要关了就不等前一次，重复存一遍不碍事
            if (sending && !leaving) return;
            sending = true;
            try {
                while (waiting.size) await post(leaving);
                unfinished.delete(shelf);
            } catch {
                /* 留着，下面说明 */
            } finally {
                sending = false;
                report();
            }
        },
    };
    return shelf;
}

let watching = false;
function watch(): void {
    if (watching) return;
    watching = true;
    createRoot(() =>
        createEffect(on(reachable, (up) => up && sendAll(), { defer: true })),
    );
    window.addEventListener("pagehide", () => sendAll(true));
    window.addEventListener("beforeunload", (e) => {
        if (!unsaved()) return;
        e.preventDefault();
        e.returnValue = h.unsaved(unsaved());
    });
}

/** 一篇论文的高亮；上次离开时还没存完的，接着用原来那一份 */
export function openHighlights(taskId: string): HighlightShelf {
    watch();
    const kept = [...unfinished].find((shelf) => shelf.taskId === taskId);
    return kept ?? createShelf(taskId);
}
