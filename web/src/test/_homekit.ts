// 页面测试共用的假接口：没有声明的成员也有安静的回答，不会真的发请求出去。
//
// vi.mock 的工厂会被提升，不能引用文件顶层的 import，用例在工厂里写
// `await import("./_homekit")` 取用；本文件因此也不能引经过 ../api/client 的模块。

import { vi, type Mock } from "vitest";

/** translate/upload/shareImport 共用回执（queued 建行形，t_…0f01） */
export const RESP = {
    task_id: "t_0000000000000f01",
    status: "queued",
    events_url: "/api/task/t_0000000000000f01",
    reader_url: "/api/task/t_0000000000000f01/reader",
};

export { flush } from "./_taskkit";

/** 一个渠道也没有时的回答 */
export const EMPTY_CHANNELS = {
    channels: [],
    route: { channel_id: "auto", model: "" },
    active_id: "",
    active_model: "",
    cooling: [],
    service: "missing" as const,
};

/** 本机服务一切正常时的回答 */
export const HEALTHY = {
    ok: true,
    version: "1.0",
    commit: "abc",
    started_at: "2026-01-01T00:00:00Z",
    data_dir: "/tmp",
    compilers: { babeldoc: true, "hjfy-pdflatex": true, xelatex: true },
    agents: [],
    finder: true,
};

/** 没有声明的成员各自的回答 */
const DEFAULTS: Record<string, () => unknown> = {
    tasks: () => [],
    health: () => ({ ok: true, version: "t", compilers: {} }),
    getSettings: () => ({}),
    putSettings: () => ({}),
    getChannels: () => EMPTY_CHANNELS,
    getChannelPresets: () => ({ presets: [] }),
    arxivVersions: () => ({ arxiv_id: "", latest: null, versions: [] }),
    translate: () => RESP,
    upload: () => RESP,
    shareImport: () => RESP,
    discoverSearch: () => [],
};

/**
 * 在 `vi.mock("../api/client", async (io) => ...)` 工厂体内调用：
 *   vi.mock("../api/client", async (io) =>
 *       (await import("./_homekit")).buildApiModule(await io(), mocks));
 * mocks 缺口的 Home 面成员自动补桩（见上），防真 fetch 穿透。
 */
export function buildApiModule(
    mod: typeof import("../api/client"),
    mocks: Record<string, Mock>,
) {
    const api = { ...mod.api } as Record<string, unknown>;
    for (const [name, dflt] of Object.entries(DEFAULTS)) {
        api[name] =
            mocks[name] ??
            vi.fn().mockImplementation(() => Promise.resolve(dflt()));
    }
    for (const [name, m] of Object.entries(mocks)) api[name] = m;
    return { ...mod, api };
}

/** beforeEach 统一复位 + 默认值（各文件只声明自己要断言的成员） */
export function resetHomeMocks(mocks: Record<string, Mock>) {
    for (const m of Object.values(mocks)) m.mockReset();
    // api.tasks 返裸数组（非 {tasks} 信封——rest.ts 翻页已拍平）
    mocks.tasks?.mockResolvedValue([]);
    mocks.health?.mockResolvedValue({ ok: true, version: "t", compilers: {} });
    mocks.getSettings?.mockResolvedValue({});
    mocks.putSettings?.mockResolvedValue({});
    mocks.getChannels?.mockResolvedValue(EMPTY_CHANNELS);
    mocks.getChannelPresets?.mockResolvedValue({ presets: [] });
    mocks.arxivVersions?.mockResolvedValue({
        arxiv_id: "",
        latest: null,
        versions: [],
    });
    mocks.translate?.mockResolvedValue(RESP);
    mocks.upload?.mockResolvedValue(RESP);
    mocks.shareImport?.mockResolvedValue(RESP);
    mocks.discoverSearch?.mockResolvedValue([]);
}

export function type(el: HTMLInputElement, v: string) {
    el.value = v;
    el.dispatchEvent(new Event("input", { bubbles: true }));
}
