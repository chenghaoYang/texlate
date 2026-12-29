// 磁盘与「最近删除」：能腾出多少空间、删掉的论文还在不在，供页头的菜单使用。

import { createSignal } from "solid-js";
import { api, apiErrText, type TaskSnapshot } from "../api/client";
import { taskStore } from "../stores/tasks";
import { toast } from "../stores/toastStore";
import { did } from "../stores/undo";
import { fmtBytes } from "../taskFiles";
import { paperLabel } from "../library";
import { s } from "./strings";

const [spare, setSpare] = createSignal<number>();
const [trash, setTrash] = createSignal<readonly TaskSnapshot[]>([]);
/** spare 是中间文件的字节数，没量过时为空；trash 是最近删除的任务 */
export { spare, trash };

export async function loadTrash(): Promise<void> {
    setTrash((await api.tasks(undefined, true)) as TaskSnapshot[]);
}

/** 菜单打开之前先量好，点开时数字已经在了。量不出来就不写数字 */
export function measure(): void {
    void loadTrash().catch(() => {});
    void api
        .slimTasks({ dry: true })
        .then((report) => setSpare(report.freed_bytes))
        .catch(() => setSpare(undefined));
}

/** 清掉已结束任务的中间文件；译文、PDF 与阅读记录都留着 */
export async function slim(): Promise<void> {
    try {
        const { freed_bytes } = await api.slimTasks();
        setSpare(0);
        toast.ok(
            freed_bytes > 0 ? s.slimDone(fmtBytes(freed_bytes)) : s.slimNone,
            { key: "library:slim" },
        );
    } catch (cause) {
        toast.err(apiErrText(cause));
    }
}

/** 放回论文库 */
export async function restore(tasks: readonly TaskSnapshot[]): Promise<void> {
    const ids = tasks.map((task) => task.task_id);
    const write = async (trashed: boolean) => {
        await api.trash(ids, trashed);
        await Promise.all([taskStore.refresh(), loadTrash()]);
    };
    try {
        await write(false);
    } catch (cause) {
        toast.err(apiErrText(cause));
        return;
    }
    did({
        key: "library:trash",
        label: s.restored(ids.length, paperLabel(tasks[0])),
        undo: () => write(true),
        redo: () => write(false),
    });
}

/** 永久删除，不能撤销，由调用处先确认 */
export async function erase(tasks: readonly TaskSnapshot[]): Promise<void> {
    try {
        for (const task of tasks) await api.deleteTask(task.task_id);
    } catch (cause) {
        toast.err(apiErrText(cause));
    }
    await loadTrash().catch(() => {});
}
