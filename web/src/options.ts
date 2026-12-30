// options —— 任务选项共享常量，直接派生自 OpenAPI 生成枚举（api/client）。

import {
    API_DIALECTS as GENERATED_API_DIALECTS,
    ENGINE_NAMES,
    TARGET_LANGS as GENERATED_TARGET_LANGS,
} from "./api/client";

/** 目标语言白名单（与 server TARGET_LANGS 同源） */
export const TARGET_LANGS: string[] = [...GENERATED_TARGET_LANGS];

/** 编译引擎选项（与 server ENGINE_NAMES 同源：auto / hjfy-pdflatex / xelatex） */
export const ENGINES: string[] = [...ENGINE_NAMES];

/** LLM 网关方言（与 server API_DIALECTS 同源）——auto=按端点 host 推导 */
export const API_DIALECTS: string[] = [...GENERATED_API_DIALECTS];

/** 同时翻译的段落数，与服务端的上下限一致 */
export const CONCURRENCY = { min: 1, max: 16 };
export const clampConcurrency = (v: number): number =>
    Math.max(CONCURRENCY.min, Math.min(CONCURRENCY.max, Math.floor(v)));

/** Segmented 白名单选项：现值越表（旧配置/服务端扩列）prepend 保留可选，防静默改值 */
export const segOptsWithCurrent = (
    list: string[],
    cur: string,
    labelOf?: (v: string) => string,
): { value: string; label: string }[] => [
    ...(cur && !list.includes(cur) ? [{ value: cur, label: cur }] : []),
    ...list.map((v) => ({ value: v, label: labelOf ? labelOf(v) : v })),
];
