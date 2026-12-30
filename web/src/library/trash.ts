// 「最近删除」：删掉、放回、永久删除都只在这里。界面按下就变，写入依次送出；两张清单
// 重新读到之前，由这里记着哪些已经挪了地方，因此论文库和最近删除永远对得上。

import { createMemo, createRoot, createSignal } from "solid-js";
import { createStore, reconcile, unwrap } from "solid-js/store";
import { api, ApiError, apiErrText, type TaskSnapshot } from "../api/client";
import { paperLabel } from "../library";
import { createLine } from "../stores/line";
import { taskStore } from "../stores/tasks";
import { toast } from "../stores/toastStore";
import { perform } from "../stores/undo";
import { a, s } from "./strings";

/** 清单接口里最近删除的那一份，多一个删除时间 */
type Trashed = TaskSnapshot & { trashed_at?: number };

/** 挪一次：去了最近删除，还是回到论文库 */
interface Move {
    rows: readonly Trashed[];
    trashed: boolean;
}

/** 两张清单还没跟上的几次，按先后 */
const [moves, setMoves] = createSignal<readonly Move[]>([]);
const [bin, setBin] = createStore<{ rows: Trashed[] }>({ rows: [] });
let line = createLine();

const idOf = (row: TaskSnapshot): string => row.task_id;

/** 挪过地方的任务现在在哪里 */
const moved = createRoot(() =>
    createMemo(
        () =>
            new Map(
                moves().flatMap(({ rows, trashed }) =>
                    rows.map((row) => [idOf(row), { row, trashed }] as const),
                ),
            ),
    ),
);

/** 清单接口给出的一份，改成现在的样子 */
function current<T extends TaskSnapshot>(
    rows: readonly T[],
    trashed: boolean,
): T[] {
    if (!moved().size) return rows as T[];
    const listed = new Set(rows.map(idOf));
    return [
        ...[...moved().values()].flatMap((at) =>
            at.trashed === trashed && !listed.has(idOf(at.row))
                ? [at.row as T]
                : [],
        ),
        ...rows.filter(
            (row) => (moved().get(idOf(row))?.trashed ?? trashed) === trashed,
        ),
    ];
}

/** 论文库里的任务 */
export const inLibrary = createRoot(() =>
    createMemo(() => current(taskStore.state.tasks, false)),
);
/** 最近删除里的任务 */
export const trash = createRoot(() =>
    createMemo(() => current(bin.rows, true)),
);

export async function loadTrash(): Promise<void> {
    const rows = await api.tasks(undefined, true);
    setBin("rows", reconcile(rows as Trashed[], { key: "task_id" }));
}

/** 全部写完之后重新读两张清单，都读到了就不必再替它们记着 */
async function settle(): Promise<void> {
    const at = moves();
    await line(() => Promise.resolve());
    // 又挪了别的，由后面那一次来收尾
    if (at !== moves()) return;
    try {
        await Promise.all([taskStore.refresh(), loadTrash()]);
    } catch {
        return;
    }
    if (at === moves() && !taskStore.state.loadError) setMoves([]);
}

/** 界面立刻变；没写成就回到原样，并抛出原因 */
async function move(
    rows: readonly TaskSnapshot[],
    trashed: boolean,
): Promise<void> {
    const trashed_at = trashed ? Date.now() / 1000 : undefined;
    const step: Move = {
        trashed,
        rows: rows.map((row) => ({ ...unwrap(row), trashed_at })),
    };
    setMoves((now) => [...now, step]);
    try {
        await line(() => api.trash(rows.map(idOf), trashed));
    } catch (cause) {
        setMoves((now) => now.filter((other) => other !== step));
        throw cause;
    } finally {
        void settle();
    }
}

const KEY = "library:trash";

const throwAway = (
    rows: readonly TaskSnapshot[],
    label: string,
): Promise<boolean> =>
    perform({
        key: KEY,
        label,
        about: rows.map(idOf),
        queued: true,
        undo: () => move(rows, false),
        redo: () => move(rows, true),
    });

/** 移到最近删除，三十天内都能放回；文件此时一个不动。papers 是几篇，name 是第一篇 */
export const discard = (
    rows: readonly TaskSnapshot[],
    papers: number,
    name: string,
): Promise<boolean> => throwAway(rows, a.removed(papers, name));

/** 只删一篇的几个译本里的一个 */
export const discardEdition = (
    task: TaskSnapshot,
    name: string,
): Promise<boolean> => throwAway([task], a.removedEdition(name));

/** 放回论文库；已经放回的不再算一次 */
export async function restore(rows: readonly TaskSnapshot[]): Promise<void> {
    const here = new Set(trash().map(idOf));
    const back = rows.filter((row) => here.has(idOf(row)));
    if (!back.length) return;
    await perform({
        key: KEY,
        label: s.restored(back.length, paperLabel(back[0])),
        about: back.map(idOf),
        queued: true,
        undo: () => move(back, true),
        redo: () => move(back, false),
    });
}

/** 这时已经被放回或早已删掉的，跳过就好 */
const spared = (cause: unknown): boolean =>
    cause instanceof ApiError && (cause.status === 404 || cause.status === 409);

/**
 * 永久删除，不能撤销，由调用处先确认。排在还没写完的撤销后面，动手前重新读一次清单，
 * 只删还在里面的。
 */
export async function erase(rows: readonly TaskSnapshot[]): Promise<void> {
    const ids = new Set(rows.map(idOf));
    try {
        await line(async () => {
            await loadTrash();
            for (const id of bin.rows.map(idOf))
                if (ids.has(id))
                    await api.deleteTask(id).catch((cause: unknown) => {
                        if (!spared(cause)) throw cause;
                    });
        });
    } catch (cause) {
        toast.err(apiErrText(cause));
    }
    await loadTrash().catch(() => {});
}

/** 测试用：回到没有删过东西的状态 */
export function resetTrash(): void {
    line = createLine();
    setMoves([]);
    setBin("rows", []);
}
