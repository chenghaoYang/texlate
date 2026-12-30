// policy —— 由服务保存的设置：改了立即生效，没存上就说明原因并退回原值。

import { errText, type Settings } from "../api/client";
import { listJoin } from "../i18n";
import { settingsStore } from "../stores/settings";
import { toast } from "../stores/toastStore";
import { s } from "./strings";

/** 已经读到的设置；没读到时为空，这时不显示控件，免得先闪一下缺省值 */
export const saved = settingsStore.settings;

/** 连的是远程服务，这些设置归它的管理员 */
export const locked = settingsStore.serverMode;

export async function change(patch: Settings): Promise<void> {
    try {
        const { ignored } = await settingsStore.save(patch);
        if (ignored?.length)
            toast.err(s.ignored(listJoin(ignored)), { key: "settings" });
    } catch (cause) {
        toast.err(s.saveFailed(errText(cause)), { key: "settings" });
    }
}
