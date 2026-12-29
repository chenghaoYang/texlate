// 在 jsdom 里打开一篇论文：接口是假的，窗格是空的占位，其余都是真的阅读器。
// vi.mock 的工厂会被提升，只能在工厂里 `await import("./_readerkit")`。因此这里不引
// 经过 ../api/client 的应用模块，不然会和正在加载的假接口成环；阅读器由调用处传入。

import { vi, type Mock } from "vitest";
import type { ReaderInfo, TaskSnapshot } from "../api/client";
import { mkChannel } from "./_taskkit";
import { snap } from "./fakes";

/** 占位的窗格，不加载 pdfjs：
 *   vi.mock("../reader/panes/PdfPane", async () => ({
 *       default: (await import("./_readerkit")).mkPaneStub("pdf-pane-stub"),
 *   }));
 */
export const mkPaneStub = (className: string) => () => {
    const el = document.createElement("div");
    el.className = className;
    return el;
};

/** 原文 3 页、译文 4 页的一篇 */
export const pdfInfo = (
    tid: string,
    over: Partial<ReaderInfo> = {},
): ReaderInfo => ({
    view: "pdf",
    alignment: { kind: "pages" },
    documents: {
        original: {
            version: "v-en",
            pages: 3,
            url: `/api/files/${tid}/en.pdf`,
        },
        translated: {
            version: "v-zh",
            pages: 4,
            url: `/api/files/${tid}/zh.pdf`,
        },
    },
    ...over,
});

export const arxivSnap = (
    tid: string,
    over: Partial<TaskSnapshot> = {},
): TaskSnapshot =>
    snap(tid, { arxiv_id: "2501.14787", title: "Alpha Paper", ...over });

/** 各文件 vi.hoisted 里照这个形状写；键名就是接口名 */
export interface ReaderMocks {
    snapshot: Mock;
    files: Mock;
    reader: Mock;
    putPosition: Mock;
    openTaskEvents: Mock;
}

/** 译好的一篇，打开就能读；对照文件没有，窗格照样能摆 */
export function resetReaderMocks(
    mocks: ReaderMocks & Record<string, Mock>,
    tid: string,
) {
    for (const mock of Object.values(mocks)) mock.mockReset();
    mocks.snapshot.mockResolvedValue(arxivSnap(tid));
    mocks.files.mockResolvedValue({ artifacts: {} });
    mocks.reader.mockResolvedValue(pdfInfo(tid));
    mocks.putPosition.mockResolvedValue(undefined);
    mocks.openTaskEvents.mockImplementation(mkChannel);
    vi.stubGlobal(
        "fetch",
        vi.fn(() => Promise.resolve(new Response("{}", { status: 404 }))),
    );
}
