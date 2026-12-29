// connection —— 本机服务断开与恢复时的提示。恢复后重新读一遍公共数据；
// 各页自己的数据由页面用 onReconnect 重读。

import { createEffect, on } from "solid-js";
import { reachable } from "../api/reach";
import { loadShelf } from "../library/shelf";
import { settingsStore } from "../stores/settings";
import { taskStore } from "../stores/tasks";
import { toast } from "../stores/toastStore";
import { outdated, reloadApp } from "./freshness";
import { sh } from "./strings";

const KEY = "connection";

/** 须在组件内调用一次 */
export function watchConnection(): void {
    createEffect(
        on(
            reachable,
            (up) => {
                if (!up) {
                    toast.push({
                        kind: "wait",
                        key: KEY,
                        text: sh.unreachable,
                        ttl: Infinity,
                    });
                    return;
                }
                toast.ok(sh.reconnected, { key: KEY, ttl: 2500 });
                void taskStore.refresh();
                void settingsStore.refresh();
                void loadShelf();
                // 服务常常是因为更新才重启的
                void outdated().then((old) => {
                    if (!old) return;
                    toast.ok(sh.updated, {
                        key: KEY,
                        ttl: 20_000,
                        action: { label: sh.reload, onClick: reloadApp },
                    });
                });
            },
            { defer: true },
        ),
    );
}
