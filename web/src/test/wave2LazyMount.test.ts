// @vitest-environment jsdom
// 左右两栏用到才加载：只看译文时不去取原文；取过之后藏起来也留着，切回来不必重来。

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createComponent } from "solid-js";

const mocks = vi.hoisted(() => ({
    snapshot: vi.fn(),
    files: vi.fn(),
    reader: vi.fn(),
    putPosition: vi.fn(),
    openTaskEvents: vi.fn(),
}));
const loaded = vi.hoisted(() => [] as string[]);
vi.mock("../api/client", async (original) =>
    (await import("./_taskkit")).clientModuleMock(original, mocks),
);
vi.mock("../reader/panes/PdfPane", () => ({
    default: (props: { side: string }) => {
        loaded.push(props.side);
        const el = document.createElement("div");
        el.dataset.side = props.side;
        return el;
    },
}));

import ReaderShell from "../reader/ReaderShell";
import { s } from "../reader/chrome/strings";
import { clearReadingCacheForTest } from "../reader/state/readerStore";
import { lastView } from "../reader/state/views";
import { resetRouterForTest } from "../router";
import { taskStore } from "../stores/tasks";
import { $$, choose } from "./_dom";
import { pdfInfo, resetReaderMocks } from "./_readerkit";
import { mountToBody } from "./helpers";

const TID = "t_lazy";
const { translated, split } = s.short;

beforeEach(() => {
    localStorage.clear();
    clearReadingCacheForTest();
    loaded.length = 0;
    window.location.hash = `#/reader/${TID}`;
    resetRouterForTest();
    resetReaderMocks(mocks, TID);
});
afterEach(() => {
    lastView.set("split");
    taskStore.unwatch(TID);
    vi.unstubAllGlobals();
});

it("只看译文时不加载原文，切到对照才加载，切回来两栏都留着", async () => {
    mocks.reader.mockResolvedValue(
        pdfInfo(TID, { reading: { mode: "translated" } }),
    );
    mountToBody(() => createComponent(ReaderShell, { taskId: TID }));
    await vi.waitFor(() => expect(loaded).toEqual(["translated"]));

    await choose(split);
    await vi.waitFor(() => expect(loaded).toEqual(["translated", "original"]));

    await choose(translated);
    expect(loaded).toEqual(["translated", "original"]);
    const slot = $$("[data-side=original]")[0]?.closest<HTMLElement>(
        ".pane-slot",
    );
    expect(slot?.style.display).toBe("none");
});
