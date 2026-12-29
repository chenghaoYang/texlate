// 重试没提交成时，原因写成人话。

import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ retry: vi.fn() }));

vi.mock("../api/client", async (original) =>
    (await import("./_taskkit")).clientModuleMock(original, mocks),
);

import { ApiError } from "../api/client";
import { createTaskRetry } from "../reader/state/terminalActions";

describe("createTaskRetry（apiErrText 落点）", () => {
    it("ApiError → status/code/detail 全带；普通 Error → message", async () => {
        const onAccepted = vi.fn();
        mocks.retry.mockRejectedValueOnce(
            new ApiError(401, "需要 API Key", "auth_required"),
        );
        const r = createTaskRetry({
            taskId: () => "t_src",
            onAccepted,
        });
        await r.run();
        expect(r.retryError()).toEqual({
            status: 401,
            code: "auth_required",
            message: "需要 API Key",
        });
        expect(onAccepted).not.toHaveBeenCalled();

        mocks.retry.mockRejectedValueOnce(new Error("boom"));
        await r.run();
        expect(r.retryError()?.message).toBe("boom");
    });
});
