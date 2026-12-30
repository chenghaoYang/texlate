// @vitest-environment jsdom
// 右键文献标号能做的事，以及没填密钥时在哪里填。

import { createRoot } from "solid-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, ApiError } from "../api/client";
import { makeCmdCtx } from "../reader/cmd/commands";
import { snapshotHit, type HitCtx } from "../reader/cmd/hitContext";
import { createCommandBus } from "../reader/state/commandBus";
import { createNavController } from "../reader/state/navController";
import { createReaderStore } from "../reader/state/readerStore";
import { settingsStore } from "../stores/settings";

type Cite = Partial<HitCtx["cite"]>;
let cmd: ReturnType<typeof createCommandBus>;
let stop: () => void;

beforeEach(() => {
    createRoot((dispose) => {
        stop = dispose;
        const store = createReaderStore({ taskId: () => "t_cite" });
        cmd = createCommandBus(
            store,
            createNavController(store),
            { panesEl: () => undefined, liveEl: () => undefined },
            { canLeave: () => false, leave: () => undefined },
        );
    });
    vi.spyOn(settingsStore, "hasCredential").mockReturnValue(true);
});
afterEach(() => {
    stop();
    vi.restoreAllMocks();
});

const on = (cite: Cite) => {
    const hit = snapshotHit(document.body);
    return makeCmdCtx({ ...hit, cite: { ...hit.cite, ...cite } }, {});
};
const offered = (cite: Cite) =>
    cmd.reg
        .visible(on(cite))
        .map(({ id }) => id)
        .filter((id) => id === "cite.translate" || id === "cite.refsAll");

it("有 arXiv 编号的文献可以直接翻译，任何文献都能打开全部文献", async () => {
    const paper: Cite = { targetKind: "bib", arxivId: "2401.00001" };
    expect(offered(paper)).toEqual(["cite.translate", "cite.refsAll"]);
    expect(offered({ targetKind: "bib" })).toEqual(["cite.refsAll"]);
    expect(offered({ targetKind: "figure", arxivId: "2401.00001" })).toEqual(
        [],
    );

    const submit = vi.spyOn(cmd.ct, "submit").mockResolvedValue({} as never);
    await cmd.reg.run("cite.translate", on(paper));
    expect(submit).toHaveBeenCalledWith("2401.00001");
    await cmd.reg.run("cite.refsAll", on(paper));
    expect(cmd.refsOpen()).toBe(true);
});

it("没填密钥时打开文献面板来填；关掉以后再打开，不再问先前那一篇", async () => {
    vi.spyOn(api, "translate").mockRejectedValue(
        new ApiError(401, "auth required", "auth_required"),
    );
    await cmd.ct.submit("2409.99999");
    expect(cmd.refsOpen()).toBe(true);
    // 面板打开时接过去，关上时撤下
    const ask = vi.fn();
    cmd.ct.setAuthHost(ask);
    expect(ask).toHaveBeenCalledTimes(1);
    cmd.ct.setAuthHost(undefined);
    cmd.ct.setAuthHost(ask);
    expect(ask).toHaveBeenCalledTimes(1);
});
