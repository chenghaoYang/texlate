// service —— 本机服务的近况：在不在、什么时候启动、数据放在哪里、排版工具齐不齐。

import { onMount } from "solid-js";
import { isLocalHealth, type Health } from "../api/client";
import { askHealth, health } from "../stores/health";

type LocalHealth = Extract<Health, { data_dir: string }>;

/** 还没问到时为 undefined，没有连上时为 null */
export function service(): LocalHealth | null | undefined {
    const now = health();
    if (!now) return now;
    return isLocalHealth(now) ? now : null;
}

/** 须在组件内调用：打开页面时问一次 */
export function askService(): void {
    onMount(() => void askHealth());
}
