// 一篇论文的文件：译文 PDF、其余下载项与分享包。

import { api, apiErrText, type TaskSnapshot } from "../api/client";
import { pick } from "../i18n/pick";
import { toast } from "../stores/toastStore";
import { downloadItems } from "../taskFiles";
import { showMenu } from "../ui/menu";

const s = pick(
    { none: "这篇还没有可以下载的文件" },
    { none: "This paper has no files to download yet" },
);

/** 像点了一个链接那样打开或下载，Mac 应用与浏览器都认 */
export function follow(url: string, download: boolean): void {
    const link = document.createElement("a");
    link.href = url;
    if (download) link.download = "";
    else {
        link.target = "_blank";
        link.rel = "noopener";
    }
    document.body.append(link);
    link.click();
    link.remove();
}

export const openTranslatedPdf = (task: TaskSnapshot): void =>
    follow(api.fileUrl(task.task_id, "zh.pdf"), false);

/** 列出全部文件，选一个就下载；清单在点开时才读取 */
export async function showDownloads(
    task: TaskSnapshot,
    at: MouseEvent | Element,
): Promise<void> {
    try {
        const { artifacts } = await api.files(task.task_id);
        const items = downloadItems(
            Object.fromEntries(
                Object.entries(artifacts).map(([kind, file]) => [
                    kind,
                    file.url,
                ]),
            ),
        );
        if (!items.length) {
            toast.err(s.none);
            return;
        }
        showMenu(
            at,
            items.map(({ label, url }) => ({
                label,
                run: () => follow(url, true),
            })),
        );
    } catch (cause) {
        toast.err(apiErrText(cause));
    }
}
