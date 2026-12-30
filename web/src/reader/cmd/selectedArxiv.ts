// 选中的字里有别的论文的 arXiv 编号时多出来的一条命令：没译过就去译，译好了就打开，
// 译到哪一步写在名字里。

import { api } from "../../api/client";
import { t } from "../../i18n";
import { refViewOf } from "../../library";
import { hrefOf, navigate } from "../../router";
import { taskStore } from "../../stores/tasks";
import type { CmdCtx, Registry } from "./commands";

export const SELECTED_ARXIV = "sel.arxiv";

const viewOf = (id: string) => {
    const row = taskStore.taskByArxiv(id);
    return refViewOf(row, row && taskStore.live(row.task_id));
};

export function selectedArxivLabel(id: string): string {
    const { phase, pct } = viewOf(id);
    switch (phase) {
        case "queued":
            return `${t.cite.queued}… · ${id}`;
        case "running": {
            const done = pct > 0 ? ` ${Math.round(pct)}%` : "";
            return `${t.cite.translating}${done} · ${id}`;
        }
        case "done":
            return `${t.cite.openZh} ${id}`;
        case "failed":
            return `${t.cite.retryRef} ${id}`;
        case "needsAuth":
            return `${t.citeTran.authKeyCta} · ${id}`;
        default:
            return `${t.cite.translate} ${id}`;
    }
}

async function retry(taskId: string): Promise<void> {
    const next = await api.retry(taskId);
    // 服务端另起了一次翻译的，原来那一次照旧
    if (next.task_id !== taskId) return;
    taskStore.resetLive(taskId, { pin: false });
    taskStore.patch(taskId, {
        status: next.status,
        stage: undefined,
        message: undefined,
        error: null,
        progress: 0,
    });
}

export function registerSelectedArxiv(
    reg: Registry<CmdCtx>,
    translate: (id: string) => Promise<unknown>,
): void {
    reg.register({
        id: SELECTED_ARXIV,
        title: "cite.translate",
        sec: "sel",
        bar: true,
        when: ({ hit }) => !!hit.sel.arxivId,
        run: async ({ hit }) => {
            const id = hit.sel.arxivId;
            if (!id) return;
            const { phase, taskId } = viewOf(id);
            if (phase === "idle") await translate(id);
            else if (phase === "failed" && taskId) await retry(taskId);
            else if (taskId) navigate(hrefOf({ page: "reader", taskId }));
        },
    });
}
