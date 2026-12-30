// 重试没提交成、分享没打成包时，原因写成人话。

import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ retry: vi.fn(), sharePack: vi.fn() }));

vi.mock("../api/client", async (original) =>
    (await import("./_taskkit")).clientModuleMock(original, mocks),
);

import { ApiError } from "../api/client";
import { t } from "../i18n";
import {
    createSharePack,
    createTaskRetry,
} from "../reader/state/terminalActions";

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

describe("createSharePack（没打成包的原因）", () => {
    const { shareErrState, shareErrRejected, shareErrFailed } = t.reader;

    it.each([
        [
            "还在翻译",
            new ApiError(409, "running", "invalid_state"),
            shareErrState,
        ],
        ["还在翻译，没给代号", new ApiError(409, "running"), shareErrState],
        [
            "不能分享",
            new ApiError(422, "kind=share", "share_pack_rejected"),
            shareErrRejected,
        ],
        [
            "打包出错",
            new ApiError(500, "disk full", "share_pack_failed"),
            shareErrFailed,
        ],
    ])("%s：说清原因，附上服务给的细节", async (_, cause, why) => {
        mocks.sharePack.mockRejectedValueOnce(cause);
        const share = createSharePack(() => "t_src");
        await share.pack();
        expect(share.error()?.message).toContain(why);
        expect(share.error()?.message).toContain(cause.detail);
        expect(share.error()?.message).not.toContain("share_pack");
        expect(share.busy()).toBe(false);
    });

    it("没有细节时不留空括号；没见过的原因照原话说", async () => {
        const said = async (cause: Error) => {
            mocks.sharePack.mockRejectedValueOnce(cause);
            const share = createSharePack(() => "t_src");
            await share.pack();
            return share.error()?.message;
        };
        expect(await said(new ApiError(409, "", "invalid_state"))).toBe(
            shareErrState,
        );
        expect(await said(new ApiError(500, "oops", "internal"))).toBe("oops");
        expect(await said(new TypeError("net down"))).toBe("net down");
    });
});
