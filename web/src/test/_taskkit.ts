// 任务状态测试的共用件。vi.mock 工厂会被提升，不能引用文件顶层的 import，
// 工厂里用 `await import("./_taskkit")` 取用。因此本文件：
//   - 不引 solid-js/web 与组件：它们一加载就访问 window，node 环境里会出错；
//   - 不引经过 ../api/client 的模块：会与正在加载的假接口成环，拿到真接口。
// 需要 store 的函数由调用处传入。

import { afterEach, vi, type Mock } from "vitest";
import type {
    TaskChannel,
    TaskEventHandlers,
    TaskSnapshot,
} from "../api/client";
/** unwatch 能力面——调用方注入 taskStore（本件不得静态引 stores，成环见头注） */
export interface Unwatcher {
    unwatch(taskId: string): void;
}

/** 一拍宏任务——Solid 渲染/微任务链沉降 */
export const flush = () => new Promise((r) => setTimeout(r, 0));

// snap(id, over) 归一到共享 fakes.ts（status↔progress 耦合同源：done→100
// 否则 40）——本件不再私存一份快照桩
export { snap } from "./fakes";

/**
 * live 族快照桩工厂：mkSnap(over?) → (id, status, updated) 签名。
 * done 归一 progress=100 否则 40；updated=0 回基线戳（live 族文件同口径）。
 */
export const mkSnap =
    (over: Partial<TaskSnapshot> = {}) =>
    (
        id: string,
        status: TaskSnapshot["status"],
        updated = 0,
    ): TaskSnapshot => ({
        task_id: id,
        kind: "arxiv",
        status,
        progress: status === "done" ? 100 : 40,
        message: "",
        counters: {},
        error: null,
        artifacts: {},
        warnings: [],
        published_rev: 0,
        last_seq: 0,
        art: { motif: "field", hue: 255, seed: 1 },
        created_at: 1_700_000_000,
        updated_at: updated || 1_700_000_000,
        ...over,
    });

/**
 * ../api/client vi.mock 工厂共用件：importOriginal 直接传入（工厂内 await
 * 解析），mocks 按键名分流——openTaskEvents 是顶层导出，其余进 api 覆写。
 * 用法：`vi.mock("../api/client", (o) => kit.clientModuleMock(o, mocks))`。
 */
export const clientModuleMock = async <M extends { api: object }>(
    importOriginal: () => Promise<M>,
    mocks: Record<string, unknown>,
    topKeys: readonly string[] = ["openTaskEvents"],
) => {
    const mod = await importOriginal();
    const api: Record<string, unknown> = { ...mod.api };
    const top: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(mocks)) {
        if (topKeys.includes(k)) top[k] = v;
        else api[k] = v;
    }
    return { ...mod, api, ...top };
};

/** openTaskEvents 通道桩：closed 随 close() 翻转（生产 TaskChannel 同语义） */
export const mkChannel = (): TaskChannel & { close: Mock } => {
    const ch = {
        closed: false,
        close: vi.fn(() => {
            ch.closed = true;
        }),
    };
    return ch;
};

// ---- openTaskEvents mock 访问件：各文件 hoisted mocks 对象作参传入 ----

export const handlersOf = (
    mocks: { openTaskEvents: Mock },
    i: number,
): TaskEventHandlers =>
    mocks.openTaskEvents.mock.calls[i]?.[1] as TaskEventHandlers;

export const channelOf = (mocks: { openTaskEvents: Mock }, i: number) =>
    mocks.openTaskEvents.mock.results[i]?.value as TaskChannel & {
        close: Mock;
    };

export const openedFor = (mocks: { openTaskEvents: Mock }) =>
    mocks.openTaskEvents.mock.calls.map((c) => c[0] as string);

/**
 * afterEach 统一摘 watch：used 桶收集的 taskId 全 unwatch 并清桶（幂等）。
 * store 由调用方注入（taskStore）——本件静态引它会与 vi.mock 工厂成环。
 * 在文件顶层调用一次即注册；计时器复位等其他清理仍归各文件 afterEach。
 */
export const trackWatches = (used: string[], store: Unwatcher) => {
    afterEach(() => {
        for (const id of used) store.unwatch(id);
        used.length = 0;
    });
};
