// 用户自己上传的文件引用了什么不外传，文献表先照文件里的写法导出。导出之后说一声，
// 要不要联网补全由他来点。

import { api } from "../../api/client";
import { follow } from "../../library/files";
import { toast } from "../../stores/toastStore";
import type { TaskDownload } from "../../taskFiles";
import type { ReaderStore } from "../state/readerStore";
import { s } from "./strings";

/** 读完一句话再决定点不点 */
const STAY_MS = 9000;

/** 下载开始之后调用；别的文件、公开论文的文献表都不用说 */
export function bibNote(
    store: Pick<ReaderStore, "taskId" | "published">,
    { kind }: Pick<TaskDownload, "kind">,
): void {
    if (kind !== "refs.bib" || store.published()) return;
    const taskId = store.taskId();
    toast.ok(s.bib.asWritten, {
        key: "refs.bib",
        ttl: STAY_MS,
        action: {
            label: s.bib.complete,
            onClick: () => {
                const options = { download: true, online: true };
                follow(api.refsBibUrl(taskId, options), true);
                toast.ok(s.bib.completing, { key: "refs.bib" });
            },
        },
    });
}
