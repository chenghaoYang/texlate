// @vitest-environment jsdom
// 阅读器的外壳：有哪几个视图、标题写什么，打不开、没译好时怎么说，以及「…」、译文信息和分享。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    snapshot: vi.fn(),
    files: vi.fn(),
    reader: vi.fn(),
    putPosition: vi.fn(),
    openTaskEvents: vi.fn(),
    retry: vi.fn(),
    sharePack: vi.fn(),
    deleteTask: vi.fn(),
}));
vi.mock("../api/client", async (original) =>
    (await import("./_taskkit")).clientModuleMock(original, mocks),
);
vi.mock("../reader/panes/PdfPane", async () => ({
    default: (await import("./_readerkit")).mkPaneStub("pdf-pane-stub"),
}));

import { ApiError, type TaskSnapshot } from "../api/client";
import { immersive, resetRouterForTest, route } from "../router";
import ReaderShell from "../reader/ReaderShell";
import { s } from "../reader/chrome/strings";
import { clearReadingCacheForTest } from "../reader/state/readerStore";
import { lastView } from "../reader/state/views";
import { taskStore } from "../stores/tasks";
import { MenuHost } from "../ui/menu";
import { $$, choose, press, text } from "./_dom";
import { arxivSnap, pdfInfo, resetReaderMocks } from "./_readerkit";
import { flush } from "./_taskkit";
import { mountToBody } from "./helpers";

const TID = "t_shell";
const { original, translated, split, insight } = s.short;
const is = (over: Partial<TaskSnapshot>) =>
    mocks.snapshot.mockResolvedValue(arxivSnap(TID, over));

async function open() {
    mountToBody(() => (
        <>
            <ReaderShell taskId={TID} />
            <MenuHost />
        </>
    ));
    for (let i = 0; i < 8; i++) await flush();
}
const views = () => $$(".rd-views [role=radio]").map(text);
const shown = () => text($$(".rd-views [aria-checked=true]")[0]);
/** 看得见的几栏 */
const panes = () =>
    $$(".pane-slot").filter(({ style }) => style.display !== "none").length;
const menu = async () => {
    await choose(s.more);
    return $$("[role^=menuitem]").map(text);
};

beforeEach(async () => {
    clearReadingCacheForTest();
    localStorage.clear();
    window.location.hash = `#/reader/${TID}`;
    resetRouterForTest();
    resetReaderMocks(mocks, TID);
    // 问过的信息会一直留着用，不清掉，每个用例看到的都是第一个用例的论文
    await taskStore.remove(TID);
});
afterEach(() => {
    lastView.set("split");
    taskStore.unwatch(TID);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("视图", () => {
    it("只列有内容的，打开时停在上次用的那个", async () => {
        mocks.reader.mockResolvedValue(
            pdfInfo(TID, { reading: { mode: "translated" } }),
        );
        await open();
        // 没有源码，就没有重排
        expect(views()).toEqual([original, translated, split, insight]);
        expect(shown()).toBe(translated);
        expect(panes()).toBe(1);

        await choose(split);
        expect(panes()).toBe(2);
    });

    it("只有原文时不摆视图，也没有左右两栏的那几样", async () => {
        const { documents } = pdfInfo(TID);
        mocks.reader.mockResolvedValue(
            pdfInfo(TID, {
                view: "dom",
                documents: { original: documents.original },
            }),
        );
        await open();
        expect($$(".rd-views")).toHaveLength(0);
        expect(await menu()).not.toContain(s.swap);
    });

    it("左右两栏的宽度可以用键盘调，下次打开还在", async () => {
        localStorage.setItem("texlate.reader.splitPct", "0.95");
        await open();
        const divider = $$(".pane-divider")[0];
        const now = () => divider.getAttribute("aria-valuenow");
        expect(now()).toBe("75");
        divider.focus();
        press("ArrowLeft");
        press("ArrowLeft", { shiftKey: true });
        expect(now()).toBe("68");
        expect(
            Number(localStorage.getItem("texlate.reader.splitPct")),
        ).toBeCloseTo(0.68);
    });
});

describe("还没有论文可读", () => {
    it("取的时候标题和返回已经在了，不留一片空白", async () => {
        taskStore.upsert(arxivSnap(TID));
        mocks.reader.mockReturnValue(new Promise(() => {}));
        await open();
        expect(text($$(".rd-heading")[0])).toContain("Alpha Paper");
        expect($$("[role=status]")).toHaveLength(1);
        expect($$(".rd-page")).toHaveLength(0);
        // 译好的论文，侧栏一开始就让开
        expect(immersive()).toBe(true);
    });

    it("打不开时说原因，能再试一次", async () => {
        mocks.reader.mockRejectedValue(new ApiError(500, "磁盘读不出来"));
        await open();
        expect(text($$(".rd-blank")[0])).toContain("磁盘读不出来");
        expect(immersive()).toBe(false);
        mocks.reader.mockResolvedValue(pdfInfo(TID));
        await choose(s.reload);
        for (let i = 0; i < 6; i++) await flush();
        expect(panes()).toBe(2);
    });

    it("只有文件可以下载的，直接给下载", async () => {
        is({ kind: "docx", artifacts: { zh_docx: "/f/zh.docx" } });
        mocks.reader.mockRejectedValue(new ApiError(404, "没有对照"));
        await open();
        expect(text($$(".rd-blank")[0])).toContain(s.filesTitle);
        expect($$(".rd-blank a[download]").length).toBeGreaterThan(0);
        expect(views()).toEqual([]);
    });

    it("翻译失败的，说清楚为什么，能再来一次", async () => {
        is({ status: "fault", error: { code: "internal", message: "x" } });
        mocks.reader.mockRejectedValue(new ApiError(404, "没有译文"));
        mocks.retry.mockResolvedValue({ task_id: TID, status: "queued" });
        await open();
        expect($$(".rd-blank .ui-empty")).toHaveLength(1);
        expect(immersive()).toBe(false);
        await choose(s.retry, $$(".rd-blank")[0]);
        expect(mocks.retry).toHaveBeenCalledOnce();
        expect($$(".task-progress")).toHaveLength(1);
    });
});

describe("有几段没有译成", () => {
    beforeEach(() => is({ status: "partial" }));

    it("提示一行，关掉后这次不再出现", async () => {
        await open();
        expect($$(".rd-notice")).toHaveLength(1);
        await choose(s.close, $$(".rd-notice")[0]);
        expect($$(".rd-notice")).toHaveLength(0);
    });

    it("精读和译文无关，不占它的地方", async () => {
        mocks.reader.mockResolvedValue(
            pdfInfo(TID, { reading: { mode: "insight" } }),
        );
        await open();
        expect(shown()).toBe(insight);
        expect($$(".rd-notice")).toHaveLength(0);
    });

    it("再翻译一次没成，原因写在按钮旁边", async () => {
        mocks.retry.mockRejectedValue(new ApiError(503, "服务正忙"));
        await open();
        await choose(s.retry, $$(".rd-notice")[0]);
        expect(text($$(".rd-notice [role=alert]")[0])).toContain("服务正忙");
    });
});

describe("译文信息", () => {
    it("点标题打开：模型、排版引擎、用量和提醒都在这里，工具栏里没有", async () => {
        is({
            model: "some-model",
            published_engine: "xelatex",
            counters: { tokens: 193_895, total: 270 },
            usage: { prompt_tokens: 175_914, completion_tokens: 17_981 },
            warnings: ["[latex_warn] 第 3 页有一行超出版心"],
        });
        await open();
        expect(text($$(".rd-bar")[0])).not.toMatch(/tok|词元|some-model/);
        $$(".rd-heading")[0].click();
        await flush();
        const facts = text($$(".rd-facts")[0]);
        for (const word of ["some-model", "XeLaTeX", "193,895", "超出版心"])
            expect(facts).toContain(word);
        await choose(s.close, $$(".rd-facts")[0]);
        expect($$(".rd-facts[open]")).toHaveLength(0);
    });
});

describe("分享", () => {
    const openShare = async () => {
        await open();
        await choose(s.more);
        await choose(s.share);
        return $$(".rd-share")[0];
    };

    it("打好一个包，可以下载，也可以复制编号", async () => {
        let finish: (pack: object) => void = () => {};
        mocks.sharePack.mockReturnValue(new Promise((r) => (finish = r)));
        const writeText = vi.fn().mockResolvedValue(undefined);
        vi.stubGlobal("navigator", { clipboard: { writeText } });
        const panel = await openShare();
        await choose(s.pack, panel);
        // 正在打包时再点也只有一次
        const busy = panel.querySelector<HTMLButtonElement>(".btn-primary")!;
        expect([text(busy), busy.disabled]).toEqual([s.packing, true]);
        finish({ share_key: "key-1", url: "/s/key-1.zip", bytes: 20_480 });
        await flush();
        expect(mocks.sharePack).toHaveBeenCalledExactlyOnceWith(TID);
        expect(panel.querySelector("a[download]")?.getAttribute("href")).toBe(
            "/s/key-1.zip",
        );
        await choose(s.copyKey, panel);
        expect(writeText).toHaveBeenCalledWith("key-1");
        expect(text(panel)).toContain(s.copied);
    });

    it("没打成时写明原因，不带代码，还能再来", async () => {
        mocks.sharePack
            .mockRejectedValueOnce(
                new ApiError(422, "缺 zh-src.zip", "share_pack_artifacts"),
            )
            .mockResolvedValue({ share_key: "k", url: "/k.zip", bytes: 1 });
        const panel = await openShare();
        await choose(s.pack, panel);
        const why = text(panel.querySelector("[role=alert]"));
        expect(why).toContain("zh-src.zip");
        expect(why).not.toContain("share_pack");
        await choose(s.pack, panel);
        expect(panel.querySelector("[role=alert]")).toBeNull();
        expect(panel.querySelector("a[download]")).not.toBeNull();
    });

    it.each([
        ["导入来的包", { kind: "share" as const }],
        ["网页版", { kind: "arxiv_html" as const }],
        ["没有 arXiv 编号", { arxiv_id: undefined }],
        ["没译成", { status: "cancelled" as const }],
    ])("%s不能分享，菜单里没有这一项", async (_, over) => {
        is(over);
        await open();
        const items = await menu();
        expect(items.length).toBeGreaterThan(3);
        expect(items).not.toContain(s.share);
    });
});

describe("返回", () => {
    it("从别的论文跳过来的，先回那一篇", async () => {
        taskStore.upsert(arxivSnap("t_from", { title: "Beta Paper" }));
        window.location.hash = `#/reader/${TID}?from=t_from`;
        resetRouterForTest();
        await open();
        await choose(s.backTo("Beta Paper"));
        expect(route()).toMatchObject({ page: "reader", taskId: "t_from" });
    });
});
