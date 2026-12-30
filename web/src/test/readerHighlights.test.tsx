// @vitest-environment jsdom
// 在阅读器里标高亮：离开这一篇、换到另一篇、关窗口，再打开都还在，也不用人确认。

import { Show } from "solid-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Highlight, HighlightsChange } from "../api/client";
import type { EventBus, FakePdf } from "./_pdfkit";

const mocks = vi.hoisted(() => ({
    snapshot: vi.fn(),
    files: vi.fn(),
    reader: vi.fn(),
    putPosition: vi.fn(),
    openTaskEvents: vi.fn(),
    highlights: vi.fn(),
    saveHighlights: vi.fn(),
}));
/** 打开过的每一份 PDF，先后为序 */
const opened = vi.hoisted(
    () => [] as { url: string; pdf: FakePdf; bus?: EventBus }[],
);

vi.mock("../api/client", async (original) =>
    (await import("./_taskkit")).clientModuleMock(original, mocks),
);
vi.mock("pdfjs-dist/build/pdf.worker.min.mjs?url", () => ({
    default: "/mock-worker.js",
}));
vi.mock("pdfjs-dist", async () => {
    const { FakePdf, line, pdfjsModule } = await import("./_pdfkit");
    return pdfjsModule((url) => {
        const pdf = new FakePdf([[line("视觉语言模型的评测", 700)], [], []]);
        opened.push({ url, pdf });
        return pdf;
    });
});
vi.mock("pdfjs-dist/web/pdf_viewer.mjs", async () => {
    const { viewerModule } = await import("./_pdfkit");
    return viewerModule((pdf, bus) => {
        opened.find((each) => each.pdf === pdf)!.bus = bus;
    });
});

import ReaderShell from "../reader/ReaderShell";
import { clearReadingCacheForTest } from "../reader/state/readerStore";
import { navigate, resetRouterForTest, route } from "../router";
import { taskStore } from "../stores/tasks";
import { commandSets } from "../ui/commands";
import { MenuHost } from "../ui/menu";
import { $$ } from "./_dom";
import { downloads } from "./_pdfkit";
import { arxivSnap, pdfInfo, resetReaderMocks } from "./_readerkit";
import { flush } from "./_taskkit";
import { mountToBody } from "./helpers";

const TID = "t_marks";
const settle = async () => {
    for (let i = 0; i < 12; i++) await flush();
};
/** 现在开着的译文 PDF 的第一页 */
const firstPage = async (id = TID) => {
    const url = `/api/files/${id}/zh.pdf`;
    const find = () => opened.findLast((each) => each.url.startsWith(url));
    await vi.waitFor(() => expect(find()?.bus).toBeDefined());
    await settle();
    const now = find()!;
    const layer = now.pdf.show(1, now.bus!);
    await settle();
    return layer;
};
const kept = new Map<string, Highlight[]>();

beforeEach(async () => {
    clearReadingCacheForTest();
    localStorage.clear();
    opened.length = 0;
    downloads.length = 0;
    kept.clear();
    window.location.hash = `#/reader/${TID}`;
    resetRouterForTest();
    resetReaderMocks(mocks, TID);
    mocks.snapshot.mockImplementation(async (id: string) => arxivSnap(id));
    mocks.reader.mockImplementation(async (id: string) => pdfInfo(id));
    mocks.highlights.mockImplementation(async (id: string) => ({
        highlights: kept.get(id) ?? [],
    }));
    mocks.saveHighlights.mockImplementation(
        async (id: string, { put = [], drop = [] }: HighlightsChange) => {
            const gone = new Set([...drop, ...put.map((mark) => mark.id)]);
            const rest = (kept.get(id) ?? []).filter((x) => !gone.has(x.id));
            kept.set(id, [...rest, ...put]);
        },
    );
    mountToBody(() => (
        <>
            <Show
                when={(() => {
                    const now = route();
                    return now.page === "reader" && now.taskId;
                })()}
                keyed
            >
                {(id) => <ReaderShell taskId={id} />}
            </Show>
            <MenuHost />
        </>
    ));
});
afterEach(() => {
    taskStore.unwatch(TID);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

it.each([
    ["回到别的页面", { page: "tasks" } as const],
    ["换到另一篇", { page: "reader", taskId: "t_other" } as const],
])("标了高亮以后%s，再打开还在原处，中间不弹窗", async (_, away) => {
    (await firstPage()).mark("模型", [112, 698, 132, 709]);
    navigate(away);
    await settle();
    expect($$("[role=dialog], [role=alertdialog]")).toEqual([]);
    navigate({ page: "reader", taskId: TID });
    const layer = await firstPage();
    expect([...layer.drawn].map((each) => each.serialize())).toMatchObject([
        { pageIndex: 0, rect: [112, 698, 132, 709] },
    ]);
});

it("标上就存好了，关窗口时不用问", async () => {
    (await firstPage()).mark("模型", [112, 698, 132, 709]);
    await settle();
    expect(kept.get(TID)).toMatchObject([
        { side: "translated", version: "v-zh", text: "模型" },
    ]);
    const closing = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(closing);
    expect(closing.defaultPrevented).toBe(false);
});

it("只看过译文时，标在原文上的也能下载，下载的那份带着高亮", async () => {
    const mark = {
        id: "m1",
        side: "original",
        version: "v-en",
        text: "模型",
        page: 2,
        rect: [112, 698, 132, 709],
        color: "#fff066",
        outline: [[112, 698, 112, 709, 132, 709, 132, 698]],
    } as Highlight;
    kept.set("t_other", [
        mark,
        // 译文换了一版，已经知道找不到原来的字：没有可下载的
        { ...mark, id: "m2", side: "translated", version: "v0", lost: "v-zh" },
    ]);
    mocks.reader.mockImplementation(async (id: string) =>
        pdfInfo(id, { reading: { mode: "translated" } }),
    );
    navigate({ page: "reader", taskId: "t_other" });
    await firstPage("t_other");
    const original = () =>
        opened.find((each) => each.url.startsWith("/api/files/t_other/en"));
    const offered = () =>
        commandSets()
            .flatMap((set) => set.commands)
            .filter(({ id }) => id.startsWith("reader-annotated-"));
    await vi.waitFor(() => expect(offered()).toHaveLength(1));
    expect(offered()[0].id).toBe("reader-annotated-original");
    expect(original()).toBeUndefined();

    void offered()[0].run?.();
    await vi.waitFor(() =>
        expect(downloads).toEqual(["t_other-en-annotated.pdf"]),
    );
    expect([...original()!.pdf.stored.values()]).toMatchObject([
        { pageIndex: 1, rect: [112, 698, 132, 709] },
    ]);
});

it("纸上的字不跟着界面的语言排，选中的范围才和字一样宽", async () => {
    document.documentElement.lang = "zh-CN";
    await firstPage();
    const paper = $$('.pane-pdf[data-side="translated"] .pdfViewer')[0];
    expect(paper.closest("[lang]")!.getAttribute("lang")).toBe("");
    document.documentElement.removeAttribute("lang");
});
