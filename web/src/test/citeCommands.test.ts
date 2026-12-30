// @vitest-environment jsdom
// 右键文献标号能做的事。

import { createRoot } from "solid-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { makeCmdCtx } from "../reader/cmd/commands";
import { snapshotHit, type HitCtx } from "../reader/cmd/hitContext";
import { createCommandBus } from "../reader/state/commandBus";
import { createNavController } from "../reader/state/navController";
import { createReaderStore } from "../reader/state/readerStore";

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
            { canLeave: () => false, leave: () => {} },
        );
    });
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
