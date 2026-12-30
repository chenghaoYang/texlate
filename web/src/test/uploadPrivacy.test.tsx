// @vitest-environment jsdom
// 用户自己上传的文件引用了什么不外传。这里数的是页面真正发出的请求：打开时一条也不查，
// 点了「联网查这一条」才查那一条；文献表照文件里的写法导出，点了才联网补全。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
    localStorage.setItem("texlate-lang", "zh");
    return { openTaskEvents: vi.fn() };
});
vi.mock("../api/client", async (original) =>
    (await import("./_taskkit")).clientModuleMock(original, mocks),
);

import type { TaskSnapshot } from "../api/client";
import ReaderShell from "../reader/ReaderShell";
import { c } from "../reader/cards/strings";
import { s } from "../reader/chrome/strings";
import { resetRouterForTest } from "../router";
import { taskStore } from "../stores/tasks";
import { toast } from "../stores/toastStore";
import { MenuHost } from "../ui/menu";
import { $$, choose, text } from "./_dom";
import { arxivSnap, pdfInfo } from "./_readerkit";
import { flush, mkChannel } from "./_taskkit";
import { mountToBody } from "./helpers";

/** 自己上传的一份，和有 arXiv 编号的一篇 */
const UPLOAD = "t_upload";
const PUBLIC = "t_public";
const PRINTED = "Vaswani et al. Attention is all you need. arXiv:1706.03762.";
const CHUNKS = [
    {
        seq: 0,
        en: "Attention works [[CITE_1]].",
        zh: "注意力有效 [[CITE_1]]。",
        status: "ok",
        ph: { "[[CITE_1]]": "\\cite{vaswani}" },
    },
    {
        seq: 1,
        en: `[[BIB_1]] ${PRINTED}`,
        zh: `[[BIB_1]] ${PRINTED}`,
        status: "ok",
        ph: { "[[BIB_1]]": "\\bibitem{vaswani}" },
    },
];
const TITLE = "Attention Is All You Need";

interface Sent {
    path: string;
    body?: { refs: Record<string, string>[]; asked?: boolean };
}
let sent: Sent[] = [];
/** 会让服务去问 Semantic Scholar 或 Crossref 的，以及页面自己直接发到外面的 */
const outside = () =>
    sent.filter(({ path }) => /refs\/lookup|online=1|^https?:/.test(path));

let answer: () => unknown;
/** 只有这几个地址有内容，别的照服务那样回 404 */
function serve(tid: string, over: Partial<TaskSnapshot>) {
    const answers: Record<string, () => unknown> = {
        [`/api/task/${tid}`]: () => arxivSnap(tid, over),
        [`/api/task/${tid}/files`]: () => ({ artifacts: {} }),
        [`/api/task/${tid}/refs/kept`]: () => ({ kept: {} }),
        [`/api/task/${tid}/refs/lookup`]: () => answer(),
        [`/api/task/${tid}/reader`]: () =>
            pdfInfo(tid, { view: "html", dual_url: "/dual.json" }),
        "/dual.json": () => ({ version: 2, chunks: CHUNKS }),
    };
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
        const body = init?.body as string | undefined;
        sent.push({ path: input, body: body && JSON.parse(body) });
        const found = answers[input.split("?")[0]]?.();
        return new Response(JSON.stringify(found ?? { detail: "没有" }), {
            status: found ? 200 : 404,
            headers: { "content-type": "application/json" },
        });
    });
}

async function open(tid: string, over: Partial<TaskSnapshot> = {}) {
    serve(tid, over);
    window.location.hash = `#/reader/${tid}`;
    resetRouterForTest();
    mountToBody(() => (
        <>
            <ReaderShell taskId={tid} />
            <MenuHost />
        </>
    ));
    await vi.waitFor(() => expect($$(".pane-html .cite-ref")).toHaveLength(2), {
        timeout: 4000,
    });
    await flush();
}
const upload = () => open(UPLOAD, { kind: "upload_tex", arxiv_id: undefined });

/** 从正文里那个编号打开文献卡 */
async function openCard() {
    $$(".pane-html .cite-ref")[0].dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
    );
    await flush();
    await choose("查看引用条目");
    return $$(".cite-card")[0];
}

beforeEach(() => {
    sent = [];
    answer = () => ({ meta: { vaswani: { title: TITLE } }, degraded: false });
    mocks.openTaskEvents.mockImplementation(mkChannel);
});
afterEach(() => {
    for (const tid of [UPLOAD, PUBLIC]) taskStore.unwatch(tid);
    toast.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("打开一篇", () => {
    it("自己上传的文件，一条也不查", async () => {
        await upload();
        expect(outside()).toEqual([]);
    });

    it("有 arXiv 编号的论文，整张表一起查一次", async () => {
        await open(PUBLIC);
        expect(outside()).toEqual([
            {
                path: `/api/task/${PUBLIC}/refs/lookup`,
                body: { refs: [{ key: "vaswani", arxivId: "1706.03762" }] },
            },
        ]);
        expect(text(await openCard())).toContain(TITLE);
    });
});

describe("上传的文件里点开一条文献", () => {
    it("先看到文件里印着的那一条，点了才查，而且只查这一条", async () => {
        await upload();
        const card = await openCard();
        expect(text(card)).toContain("Attention is all you need");
        expect(text(card)).not.toContain(TITLE);
        expect(outside()).toEqual([]);

        await choose(c.lookUp.idle, card);
        expect(outside().map(({ body }) => body)).toEqual([
            {
                asked: true,
                refs: [
                    { key: "vaswani", arxivId: "1706.03762", text: PRINTED },
                ],
            },
        ]);
        expect(text(card)).toContain(TITLE);
        expect(text(card)).not.toContain(c.lookUp.idle);
    });

    it("查到的留在这次阅读里，再打开不用再查", async () => {
        await upload();
        await choose(c.lookUp.idle, await openCard());
        const again = await openCard();
        expect(text(again)).toContain(TITLE);
        expect(outside()).toHaveLength(1);
    });

    it("没连上可以再试，没有查到就说没有", async () => {
        await upload();
        const card = await openCard();
        answer = () => ({ meta: {}, degraded: true });
        await choose(c.lookUp.idle, card);
        answer = () => ({ meta: {}, degraded: false });
        await choose(c.lookUp.failed, card);
        expect(text(card)).toContain(c.lookUp.none);
        await choose(c.lookUp.none, card);
        expect(outside()).toHaveLength(2);
    });
});

describe("导出文献表", () => {
    /** 点过的下载地址 */
    const saved: string[] = [];
    const save = async () => {
        saved.length = 0;
        const click = vi.spyOn(HTMLAnchorElement.prototype, "click");
        click.mockImplementation(function (this: HTMLAnchorElement) {
            saved.push(this.getAttribute("href") ?? "");
        });
        await choose(s.more);
        await choose(s.download);
        await choose("文献表 .bib");
    };

    it("上传的文件照原样导出并说明，点了才联网补全", async () => {
        await upload();
        await save();
        const file = `/api/task/${UPLOAD}/refs.bib?download=1`;
        expect(saved).toEqual([file]);
        const [note] = toast.toasts();
        expect(note.text).toBe("按文件里的写法导出，没有联网补全");
        expect(note.action?.label).toBe("联网补全");
        toast.act(note.id);
        expect(saved).toEqual([file, `${file}&online=1`]);
    });

    it("公开论文直接导出，不用说明", async () => {
        await open(PUBLIC);
        await save();
        expect(saved).toHaveLength(1);
        expect(toast.toasts()).toEqual([]);
    });
});
