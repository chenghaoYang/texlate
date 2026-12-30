// service —— 本机服务的近况：在不在、什么时候启动、数据放在哪里、排版工具齐不齐。

import { createSignal, onMount } from "solid-js";
import { isLocalHealth, type Health } from "../api/client";
import { fetchHealthShared } from "../home/health";

type LocalHealth = Extract<Health, { data_dir: string }>;

const [service, setService] = createSignal<LocalHealth | null>();
export {
    /** 还没问到时为 undefined，没有连上时为 null */
    service,
};

/** 须在组件内调用：打开页面时问一次 */
export function askService(): void {
    onMount(async () => {
        const health = await fetchHealthShared();
        setService(isLocalHealth(health) ? health : null);
    });
}
