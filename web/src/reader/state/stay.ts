// 在这篇论文上停留了多久。这里只如实报时长，算不算在读由服务判断。

import { createEffect, createMemo, on, onCleanup } from "solid-js";
import { api } from "../../api/client";
import type { ReaderStore } from "./readerStore";

/** 隔这么久报一次。一次也最多算这么久，电脑睡着的那段不算 */
const EVERY_MS = 30_000;

/** 须在组件内调用：有内容可读、窗口也看得见的时候计时 */
export function countStay(store: ReaderStore): void {
    const paper = createMemo(() =>
        store.hasPaper() ? store.taskId() : undefined,
    );
    createEffect(
        on(paper, (id) => {
            if (!id) return;
            let since: number | undefined;
            const report = () => {
                if (since === undefined) return;
                const now = performance.now();
                const seconds = Math.min(now - since, EVERY_MS) / 1000;
                if (seconds < 1) return;
                since = now;
                void api
                    .putPosition(
                        id,
                        { seconds: Math.round(seconds) },
                        { keepalive: true },
                    )
                    .catch(() => undefined);
            };
            const follow = () => {
                report();
                since = document.hidden ? undefined : performance.now();
            };
            follow();
            const timer = window.setInterval(report, EVERY_MS);
            document.addEventListener("visibilitychange", follow);
            window.addEventListener("pagehide", report);
            onCleanup(() => {
                report();
                window.clearInterval(timer);
                document.removeEventListener("visibilitychange", follow);
                window.removeEventListener("pagehide", report);
            });
        }),
    );
}
