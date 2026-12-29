// 从论文库发起精读：写好的直接打开，没写过的打开并开始写；几篇一起时在后台写。

import { api, apiErrText } from "../api/client";
import { isLive } from "../insight/reading";
import { findCommand } from "../shell/menubar";
import { toast } from "../stores/toastStore";
import { commandSets } from "../ui/commands";
import { readable } from "./desk";
import type { Entry } from "./entries";
import { a } from "./strings";

/** 精读要对照原文 PDF，网页版译本没有 */
export const canStudy = (entry: Entry): boolean =>
    readable(entry) &&
    !!entry.task.published_rev &&
    entry.task.kind !== "arxiv_html";

const showProgress = () => findCommand(commandSets(), "insight.batch")?.run();

/** 写完的不会重写，停在半路的接着写 */
export async function study(
    entries: readonly Entry[],
    open: (entry: Entry) => void,
): Promise<void> {
    const ids = entries.map(({ task }) => task.task_id);
    try {
        if (ids.length === 1) {
            // 先动笔再打开，面板第一次读到的就是正在写的这一版
            await api.requestInsight(ids[0], {
                action: "analyze",
                question: "",
            });
            open(entries[0]);
            return;
        }
        const { papers } = await api.batchInsights({
            action: "analyze",
            tasks: ids,
        });
        const busy = ids.filter((id) => isLive(papers[id])).length;
        toast.ok(busy ? a.studying(busy) : a.studied(ids.length), {
            key: "insight:batch",
            action: { label: a.showStudies, onClick: showProgress },
        });
    } catch (cause) {
        toast.err(apiErrText(cause), { key: "insight:batch" });
    }
}
