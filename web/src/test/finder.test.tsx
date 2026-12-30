// @vitest-environment jsdom
// 两栏共用的查找条：换视图后才露出来的那一栏，命中的字也标上。

import { createSignal } from "solid-js";
import { expect, it, vi } from "vitest";

import Finder from "../reader/chrome/Finder";
import type { CommandBus } from "../reader/state/commandBus";
import type { NavController } from "../reader/state/navController";
import type { ReaderStore } from "../reader/state/readerStore";
import type { DocId } from "../reader/logic/alignment";
import { $$, type } from "./_dom";
import { mountToBody } from "./helpers";

const pdf = () => {
    const eventBus = { on: vi.fn(), off: vi.fn(), dispatch: vi.fn() };
    const asked = () =>
        eventBus.dispatch.mock.calls.map(([name, data]) =>
            name === "find" ? data.query : name,
        );
    return { session: { eventBus, findController: {} }, asked };
};

it("只看原文时查的词，换到左右对照后译文那一栏也标上，关上时一起撤掉", async () => {
    const panes = { original: pdf(), translated: pdf() };
    const [mode, setMode] = createSignal<"original" | "split">("original");
    const [open, setOpen] = createSignal(true);
    const store = {
        paneVisible: (side: DocId) => mode() === "split" || mode() === side,
        handles: () => panes,
        active: () => "original",
        dual: () => ({ chunks: [{ seq: 0, en: "a tree", zh: "一棵树" }] }),
        seqposMap: () => ({}),
    } as unknown as ReaderStore;
    const cmd = {
        findOpen: open,
        findSeed: () => null,
        setFindInputRef: () => {},
        closeFind: () => setOpen(false),
    } as unknown as CommandBus;
    mountToBody(() => (
        <Finder
            store={store}
            nav={{} as NavController}
            cmd={cmd}
            row={document.body}
        />
    ));

    await type(".fb-input", "tree");
    await vi.waitFor(() => expect(panes.original.asked()).toEqual(["tree"]));
    expect(panes.translated.asked()).toEqual([]);

    setMode("split");
    expect(panes.translated.asked()).toEqual(["tree"]);
    expect(panes.original.asked()).toEqual(["tree"]);

    setOpen(false);
    expect(panes.translated.asked().at(-1)).toBe("findbarclose");
    expect($$(".findbar")).toHaveLength(0);
});
