// 重排稿：重排视图、参考文献和换视图时换算位置，用的都是这一份。取不到时说清是哪一种，
// 服务恢复之后自己再取。

import {
    batch,
    createEffect,
    createMemo,
    createSignal,
    on,
    onCleanup,
} from "solid-js";
import { api, ApiError, type ReadingDocument } from "../../api/client";
import { reachable } from "../../api/reach";

/** 没有源码可排、服务没有回应、排的时候出了错 */
export type Trouble = "none" | "unreachable" | "failed";

export interface Reflow {
    doc(): ReadingDocument | undefined;
    /** 为什么没有取到。再取的时候还留着，取到了才清掉 */
    trouble(): Trouble | undefined;
    busy(): boolean;
    retry(): void;
}

const KEEP = 3;
const kept = new Map<string, Promise<ReadingDocument>>();

/** 同一篇的同一版只取一次，记住最近看过的几篇 */
function fetchOnce(taskId: string, version: string): Promise<ReadingDocument> {
    const key = `${taskId} ${version}`;
    let work = kept.get(key);
    if (!work) {
        work = api.readingDocument(taskId);
        kept.set(key, work);
        work.catch(() => kept.delete(key));
        for (const old of kept.keys()) {
            if (kept.size <= KEEP) break;
            kept.delete(old);
        }
    }
    return work;
}

const troubleOf = (error: unknown): Trouble => {
    if (!(error instanceof ApiError)) return "unreachable";
    return error.code === "no_latex_source" ? "none" : "failed";
};

/** 服务看着是好的却没有取到，隔这么久再取 */
const AGAIN_AFTER = 4000;

/** 须在组件内调用 */
export function createReflow(from: {
    taskId(): string;
    /** 随译文换版而变，单段重译之后会取到新的一份 */
    version(): string;
    /** 第一次为真时开始取 */
    wanted(): boolean;
    /** 有人正等着看 */
    watched(): boolean;
}): Reflow {
    // 再取一次可能还是同一份，也要通知：上一次没排出来的，靠它重排
    const [doc, setDoc] = createSignal<ReadingDocument | undefined>(undefined, {
        equals: false,
    });
    const [trouble, setTrouble] = createSignal<Trouble>();
    const [busy, setBusy] = createSignal(false);
    const [round, setRound] = createSignal(0);
    const retry = () => setRound((n) => n + 1);
    const begun = createMemo<boolean>((was) => was || from.wanted(), false);

    createEffect(
        on(
            [begun, from.taskId, from.version, round],
            ([begun, taskId, version]) => {
                if (!begun) return;
                let gone = false;
                onCleanup(() => (gone = true));
                const settle = (why?: Trouble, next?: ReadingDocument) => {
                    if (gone) return;
                    batch(() => {
                        setBusy(false);
                        setTrouble(why);
                        if (next) setDoc(next);
                    });
                };
                setBusy(true);
                fetchOnce(taskId, version).then(
                    (next) => settle(undefined, next),
                    (error: unknown) => settle(troubleOf(error)),
                );
            },
        ),
    );

    createEffect(
        on(
            [busy, reachable, from.watched],
            ([loading, up, watched], before) => {
                const why = trouble();
                if (loading || !up || !why || why === "none") return;
                // 服务刚恢复、刚切到这里来看，马上再取
                const [was, wasUp, wasWatched] = before ?? [true];
                if (!was && (!wasUp || (watched && !wasWatched)))
                    return retry();
                if (!watched || why !== "unreachable") return;
                const timer = setTimeout(retry, AGAIN_AFTER);
                onCleanup(() => clearTimeout(timer));
            },
        ),
    );

    return { doc, trouble, busy, retry };
}
