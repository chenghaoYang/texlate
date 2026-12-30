// @vitest-environment jsdom
// 右键菜单开着时，按键只归菜单：命令表里的键（换视图）、keymap 里的键（C 复制选中）
// 和翻页都不该动后面的页面。Esc 只收菜单，带 ⌘ 的先收菜单再执行。

import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
    localStorage.setItem("texlate-lang", "zh");
    return {
        snapshot: vi.fn(),
        reader: vi.fn(),
        files: vi.fn(),
        putPosition: vi.fn(),
        readingDocument: vi.fn(),
    };
});
vi.mock("../api/client", async (importOriginal) => {
    const mod = await importOriginal<typeof import("../api/client")>();
    return { ...mod, api: { ...mod.api, ...mocks } };
});
vi.mock("../reader/panes/PdfPane", () => ({ default: () => null }));

import { render } from "solid-js/web";
import Reader from "../pages/Reader";
import { clearReadingCacheForTest } from "../reader/state/readerStore";
import { bindCommandKeys } from "../ui/commands";
import { $$, text } from "./_dom";
import { row, textPaper } from "./_readerkit";

const TID = "t_ctx";
const written: string[] = [];
let dispose = () => {};
const later = (ms = 30) => new Promise((done) => setTimeout(done, ms));
const press = async (key: string, more: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
        ...more,
    });
    (document.activeElement ?? document.body).dispatchEvent(e);
    await later();
    return e;
};
const view = () => text($$(".rd-views [aria-checked=true]")[0]);
const menu = () => $$(".ctx-menu").length;
const line = () => $$('.pane-html[data-side="translated"] [data-chunk]')[0];

beforeEach(async () => {
    clearReadingCacheForTest();
    written.length = 0;
    mocks.snapshot.mockReset().mockResolvedValue({
        task_id: TID,
        kind: "arxiv",
        status: "done",
        progress: 100,
        created_at: 1_700_000_000,
        updated_at: 1_700_000_000,
    });
    mocks.files.mockReset().mockResolvedValue({ artifacts: {} });
    mocks.putPosition.mockReset().mockResolvedValue(undefined);
    textPaper(
        mocks as never,
        TID,
        [row("First one.", "第一段。"), row("Second one.", "第二段。")],
        { reading: { mode: "split", zoom: "100%", sync: false } as never },
    );
    vi.stubGlobal(
        "ResizeObserver",
        class {
            observe() {}
            unobserve() {}
            disconnect() {}
        },
    );
    // jsdom 不排版，选中文字后浮条要问选区在哪里
    Object.assign(Range.prototype, {
        getClientRects: () => [],
        getBoundingClientRect: () => new DOMRect(),
    });
    Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
            writeText: async (said: string) => void written.push(said),
        },
    });
    dispose = render(() => {
        bindCommandKeys();
        return <Reader taskId={TID} />;
    }, document.body);
    await vi.waitFor(() =>
        expect($$(".pane-html [data-chunk]").length).toBeGreaterThan(1),
    );
    await later();
});
afterEach(() => {
    dispose();
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
});

const openMenu = async () => {
    line().dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
    );
    await later();
    expect(menu()).toBe(1);
    expect(document.activeElement!.closest(".ctx-menu")).not.toBeNull();
};

it("没有菜单时按 1 换视图；菜单开着时不换", async () => {
    const was = view();
    await openMenu();
    await press("1");
    expect(view()).toBe(was);
    expect(menu()).toBe(1);

    await press("Escape");
    await press("1");
    expect(view()).not.toBe(was);
});

it("菜单开着时按 C，不去复制后面选中的字", async () => {
    await openMenu();
    document.getSelection()!.selectAllChildren(line());
    await press("c");
    expect(written).toEqual([]);

    await press("Escape");
    await press("c");
    expect(written).toHaveLength(1);
});

it("菜单开着时按 Esc，只收菜单", async () => {
    const was = view();
    await openMenu();
    await press("Escape");
    expect(menu()).toBe(0);
    expect(view()).toBe(was);
});

it("菜单开着时按 ⌘F，先收菜单再打开查找", async () => {
    await openMenu();
    await press("Meta", { metaKey: true });
    expect(menu()).toBe(1);
    await press("f", { metaKey: true });
    expect(menu()).toBe(0);
});
