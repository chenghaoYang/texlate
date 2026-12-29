// 正在翻译的论文，一页一页地看。不翻页时跟着进度走；翻到别处就停在那里，
// 直到说要跟回去。放在模块里，去别的页面再回来时还是刚才那一页。

import { createEffect, onCleanup, untrack } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import {
    api,
    isTerminal,
    type DocInline,
    type Proof,
    type TaskSnapshot,
} from "../api/client";

/** 译得很快时一秒最多取一次 */
const PACE = 1000;

interface Seen {
    /** 哪个任务 */
    task: string;
    proof?: Proof;
    /** 正在看的页；为空时跟着进度 */
    at?: number;
}
const NOTHING: Seen = { task: "", proof: undefined, at: undefined };
const [seen, setSeen] = createStore<Seen>({ ...NOTHING });

/** 从头开始，测试用 */
export const forgetProof = (): void => setSeen({ ...NOTHING });

/** 须在组件内调用 */
export function createProof(task: () => TaskSnapshot | undefined) {
    let turn = 0;
    let last = -PACE;
    let timer: number | undefined;

    const load = async () => {
        const id = untrack(task)?.task_id;
        if (!id) return;
        const mine = ++turn;
        last = performance.now();
        const next = await api
            .proof(
                id,
                untrack(() => seen.at),
            )
            .catch((): undefined => undefined);
        if (mine !== turn || !next) return;
        // 同一页里只有刚译好的那几段会变，其余的节点不动
        if (next.page === seen.proof?.page)
            setSeen("proof", reconcile(next, { key: null, merge: true }));
        else setSeen("proof", next);
    };
    const soon = () => {
        timer ??= window.setTimeout(
            () => {
                timer = undefined;
                void load();
            },
            Math.max(0, last + PACE - performance.now()),
        );
    };
    onCleanup(() => {
        turn++;
        window.clearTimeout(timer);
    });

    createEffect(() => {
        const id = task()?.task_id;
        if (!id || id === untrack(() => seen.task)) return;
        turn++;
        last = -PACE;
        setSeen({ ...NOTHING, task: id });
    });
    createEffect(() => {
        const now = task();
        if (!now || isTerminal(now.status)) return;
        void now.counters?.done;
        void now.status;
        soon();
    });

    const turnTo = (page: number | undefined) => {
        const count = seen.proof?.pages.length ?? 0;
        const next =
            page === undefined
                ? undefined
                : Math.max(0, Math.min(count - 1, page));
        if (next === seen.at) return;
        setSeen({ at: next });
        void load();
    };
    const mine = () => seen.task === task()?.task_id;

    return {
        proof: () => (mine() ? seen.proof : undefined),
        /** 没有逐段的译文可看，如 PDF 直译和刚开始排队时 */
        blank: () => !(mine() && seen.proof?.pages.length),
        following: () => seen.at === undefined,
        turnTo,
        follow: () => turnTo(undefined),
    };
}
export type ProofView = ReturnType<typeof createProof>;

/** 第 page 页属于哪一章 */
export const sectionAt = (proof: Proof, page: number): string =>
    proof.sections.findLast((section) => section.page <= page)?.title ?? "";

/** 一段里的文字，公式与引用不算 */
export const plainOf = (items: readonly DocInline[]): string =>
    items
        .map((item) =>
            typeof item === "string"
                ? item
                : "children" in item
                  ? plainOf(item.children ?? [])
                  : " ",
        )
        .join("");
