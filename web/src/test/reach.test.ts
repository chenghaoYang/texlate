// @vitest-environment jsdom
// 本机服务断开和恢复时，请求层与页面各自该看到什么。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { s } from "../api/strings";

const HEALTH = "/api/health";

/** 每个用例用一份新的模块状态 */
async function fresh() {
    vi.resetModules();
    return import("../api/reach");
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe("本机服务是否连得上", () => {
    it("偶发的一次失败不算断线", async () => {
        const reach = await fresh();
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => new Response("{}")),
        );
        await reach.reportUnreachable();
        expect(reach.reachable()).toBe(true);
    });

    it("断开后只有一路探测，间隔越来越长，答话就算恢复", async () => {
        const reach = await fresh();
        let up = false;
        const fetcher = vi.fn(async () => {
            if (!up) throw new TypeError("Failed to fetch");
            return new Response("{}");
        });
        vi.stubGlobal("fetch", fetcher);
        void reach.reportUnreachable();
        void reach.reportUnreachable();
        await vi.advanceTimersByTimeAsync(0);
        expect(reach.reachable()).toBe(false);
        expect(fetcher).toHaveBeenCalledTimes(1);
        expect(fetcher.mock.calls[0]).toEqual([HEALTH, expect.anything()]);

        await vi.advanceTimersByTimeAsync(500);
        expect(fetcher).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(500);
        expect(fetcher).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(500);
        expect(fetcher).toHaveBeenCalledTimes(3);

        up = true;
        await vi.advanceTimersByTimeAsync(4000);
        expect(reach.reachable()).toBe(true);
    });

    it("网关答了话但服务没起来，仍算连不上", async () => {
        const reach = await fresh();
        let status = 502;
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => new Response("", { status })),
        );
        void reach.reportUnreachable();
        await vi.advanceTimersByTimeAsync(0);
        expect(reach.reachable()).toBe(false);
        status = 401;
        await vi.advanceTimersByTimeAsync(500);
        expect(reach.reachable()).toBe(true);
    });

    it("请求没有到达服务时去探测；服务自己报错、被取消时不去", async () => {
        const reach = await fresh();
        const { api } = await import("../api/client");
        const seen: string[] = [];
        const answer: { run: () => Promise<Response> } = {
            run: async () => new Response("{}", { status: 500 }),
        };
        vi.stubGlobal(
            "fetch",
            vi.fn((input: RequestInfo | URL) => {
                seen.push(String(input));
                return String(input) === HEALTH
                    ? Promise.resolve(new Response("{}"))
                    : answer.run();
            }),
        );
        await api.library().catch(() => undefined);
        expect(seen).not.toContain(HEALTH);
        answer.run = async () => {
            throw new DOMException("stop", "AbortError");
        };
        await api.library().catch(() => undefined);
        expect(seen).not.toContain(HEALTH);
        answer.run = async () => {
            throw new TypeError("Failed to fetch");
        };
        await expect(api.library()).rejects.toThrow();
        expect(seen).toContain(HEALTH);
        expect(reach.reachable()).toBe(true);
    });

    it("没连上和等太久都说清发生了什么，不把浏览器的英文报错摆出来", async () => {
        await fresh();
        const { api } = await import("../api/client");
        let cause: Error = new TypeError("Load failed");
        vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
            if (String(input) === HEALTH) return new Response("{}");
            throw cause;
        });
        await expect(api.library()).rejects.toThrow(s.unreachable);
        cause = new DOMException("The operation timed out.", "TimeoutError");
        await expect(api.library()).rejects.toThrow(s.slow);
    });
});
