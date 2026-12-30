// 模型服务的清单在设置 store 里怎样读、怎样写：没有权限时当作远程服务，晚到的旧答复不作数。

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    getChannels: vi.fn(),
    putChannels: vi.fn(),
    setChannelRoute: vi.fn(),
    getChannelPresets: vi.fn(),
    probeChannel: vi.fn(),
    channelRuntime: vi.fn(),
}));
vi.mock("../api/client", async (importOriginal) => {
    const { clientModuleMock } = await import("./_taskkit");
    return clientModuleMock(importOriginal, mocks);
});

import { ApiError } from "../api/client";
import { settingsStore } from "../stores/settings";
import { answer, serve, service, type Fake } from "./_channels";

let fake: Fake;
beforeEach(() => {
    vi.resetAllMocks();
    fake = serve(mocks, [service("p1")]);
});

describe("读清单", () => {
    it("没有权限说明连着远程服务：清单清空，这一块不显示；换回本机后恢复", async () => {
        await settingsStore.refreshChannels();
        mocks.getChannels.mockRejectedValueOnce(
            new ApiError(403, "forbidden", "forbidden"),
        );
        await settingsStore.refreshChannels();
        expect(settingsStore.channelsOff()).toBe(true);
        expect(settingsStore.channels()).toBeNull();

        await settingsStore.refreshChannels();
        expect(settingsStore.channelsOff()).toBe(false);
        expect(settingsStore.channels()?.channels[0].id).toBe("p1");
    });

    it("其他失败抛出原因，已经读到的清单留着", async () => {
        await settingsStore.refreshChannels();
        mocks.getChannels.mockRejectedValueOnce(new Error("down"));
        await expect(settingsStore.refreshChannels()).rejects.toThrow("down");
        expect(settingsStore.channels()?.channels).toHaveLength(1);
    });

    it("先问的后到，不盖掉更新的清单", async () => {
        const old = await mocks.getChannels();
        let arrive!: (view: unknown) => void;
        mocks.getChannels.mockReturnValueOnce(
            new Promise((resolve) => (arrive = resolve)),
        );
        const slow = settingsStore.refreshChannels();
        await settingsStore.setChannelRoute({ channel_id: "p1", model: "" });
        arrive(old);
        await slow;
        expect(settingsStore.channels()?.route.channel_id).toBe("p1");
    });
});

describe("写与试", () => {
    it("只改选着的模型时，以服务的答复为准", async () => {
        const route = { channel_id: "p1", model: "deepseek-chat" };
        await settingsStore.setChannelRoute(route);
        expect(fake.route).toEqual(route);
        expect(settingsStore.channels()).toMatchObject({
            route,
            active_id: "p1",
            active_model: "deepseek-chat",
        });
    });

    it("只试点名的几个；写成空数组就只问有哪些模型", async () => {
        await settingsStore.probeChannel("p1", ["m-x"]);
        expect(mocks.probeChannel).toHaveBeenLastCalledWith({
            id: "p1",
            models: ["m-x"],
        });
        await settingsStore.probeChannel("p1", []);
        expect(mocks.probeChannel).toHaveBeenLastCalledWith({
            id: "p1",
            models: [],
        });
    });

    it("试完重新读一遍清单；没有读到也照样给出结果", async () => {
        fake.answers["deepseek-chat"] = answer({ latency_s: 3 });
        await settingsStore.refreshChannels();
        mocks.getChannels.mockRejectedValueOnce(new Error("down"));
        const first = await settingsStore.probeChannel("p1", ["deepseek-chat"]);
        expect(first.models?.["deepseek-chat"].latency_s).toBe(3);
        expect(settingsStore.channels()?.channels[0].last_probe).toBeNull();

        await settingsStore.probeChannel("p1", ["deepseek-chat"]);
        expect(
            settingsStore.channels()?.channels[0].last_probe?.models?.[
                "deepseek-chat"
            ].latency_s,
        ).toBe(3);
    });
});
