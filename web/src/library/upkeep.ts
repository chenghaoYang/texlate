// 磁盘清理：中间文件占多少、清掉它们，供页头的菜单使用。

import { createSignal } from "solid-js";
import { api, apiErrText } from "../api/client";
import { toast } from "../stores/toastStore";
import { fmtBytes } from "../taskFiles";
import { s } from "./strings";
import { loadTrash } from "./trash";

/** 中间文件的字节数，没量过时为空 */
const [spare, setSpare] = createSignal<number>();
export { spare };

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
