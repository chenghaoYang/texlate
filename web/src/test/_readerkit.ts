// 在 jsdom 里打开一篇论文：接口是假的，窗格是空的占位，其余都是真的阅读器。
// vi.mock 的工厂会被提升，只能在工厂里 `await import("./_readerkit")`。因此这里不引
// 经过 ../api/client 的应用模块，不然会和正在加载的假接口成环；阅读器由调用处传入。

import { vi, type Mock } from "vitest";
import type {
    DocBlock,
    DocInline,
    DualChunk,
    ReaderInfo,
    TaskSnapshot,
} from "../api/client";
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

/** 一段话的两种写法；可以有行内公式 */
export interface Row {
    en: DocInline[];
    zh: DocInline[];
}
/** 两种语言都只是文字的一段 */
export const row = (en: string, zh: string): Row => ({ en: [en], zh: [zh] });

/** 对照文件里的写法：公式换成占位符，本体放在 `ph` */
function chunkOf({ en, zh }: Row, seq: number): DualChunk {
    const ph: Record<string, string> = {};
    const masked = (parts: DocInline[]) =>
        parts
            .map((part) => {
                if (typeof part === "string") return part;
                if (part.type !== "math") throw new Error(part.type);
                const tex = `$${part.tex}$`;
                const known = Object.keys(ph).find((key) => ph[key] === tex);
                const mark = known ?? `[[MATH_${Object.keys(ph).length + 1}]]`;
                ph[mark] = tex;
                return mark;
            })
            .join("");
    return { seq, en: masked(en), zh: masked(zh), status: "ok", ph };
}

/** 每次都算新的一版，重排稿不会用上一个用例取过的那份 */
let editions = 0;

/**
 * 重排和对照都有内容的一篇，窗格可以用真的：左右两栏是逐段的文字，不需要 pdfjs。
 * `blocks` 缺省时每行排成一段。
 */
export function textPaper(
    mocks: ReaderMocks & { readingDocument: Mock },
    tid: string,
    rows: Row[],
    over: Partial<ReaderInfo> = {},
    blocks: DocBlock[] = rows.map((text, seq) => ({
        type: "para",
        id: `b${seq}`,
        text: { seq, ...text },
    })),
) {
    mocks.reader.mockResolvedValue(
        pdfInfo(tid, {
            view: "html",
            reflow: true,
            dual_url: `/dual-${++editions}.json`,
            ...over,
        }),
    );
    mocks.readingDocument.mockResolvedValue({
        title: null,
        authors: [],
        published: "",
        references: [],
        labels: {},
        blocks,
    });
    const dual = JSON.stringify({
        version: 2,
        documents: {
            original: { version: "v-en" },
            translated: { version: "v-zh" },
        },
        chunks: rows.map(chunkOf),
    });
    vi.stubGlobal(
        "fetch",
        vi.fn(() => Promise.resolve(new Response(dual))),
    );
}
