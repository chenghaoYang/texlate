// @vitest-environment jsdom
// 解析 PDF 的线程平时一直用着；它不答话的时候，「重试」和重新打开要换一条新的。

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FakePdf } from "./_pdfkit";

const pdf = vi.hoisted(() => ({
    /** 先后启动过的线程 */
    threads: [] as { stopped: boolean }[],
    /** 每份文件交给了第几条线程 */
    used: [] as number[],
    open: (() => undefined) as () => Promise<FakePdf> | FakePdf | undefined,
}));
vi.mock("pdfjs-dist/build/pdf.worker.min.mjs?url", () => ({
    default: "/mock-worker.js",
}));
vi.mock("pdfjs-dist", async () => {
    const { pdfjsModule } = await import("./_pdfkit");
    return {
        ...pdfjsModule(() => undefined),
        PDFWorker: class {
            stopped = false;
            constructor() {
                pdf.threads.push(this);
            }
            destroy() {
                this.stopped = true;
            }
        },
        getDocument: ({ worker }: { worker: { stopped: boolean } }) => {
            pdf.used.push(pdf.threads.indexOf(worker));
            return {
                promise: Promise.resolve(pdf.open()),
                destroy: async () => undefined,
            };
        },
    };
});
vi.mock("pdfjs-dist/web/pdf_viewer.mjs", async () =>
    (await import("./_pdfkit")).viewerModule(() => undefined),
);

import { openPdf, resetPdfWorkersForTest } from "../reader/pdf/openPdf";
import { createPdfSession } from "../reader/pdf/pdfSession";
import { FakePdf as Pdf, line } from "./_pdfkit";
import { flush } from "./_taskkit";

const never = () => new Promise<FakePdf>(() => undefined);
const settle = async () => {
    for (let i = 0; i < 4; i++) await flush();
};
const show = () => {
    const container = document.createElement("div");
    const viewerEl = container.appendChild(document.createElement("div"));
    document.body.append(container);
    return createPdfSession({ url: "/a.pdf", container, viewerEl });
};

beforeEach(() => {
    resetPdfWorkersForTest();
    pdf.threads.length = 0;
    pdf.used.length = 0;
    pdf.open = () => new Pdf([[line("字", 700)]]);
});
afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
});

it("没打开成的那一份关掉以后，再打开用的是新线程，旧的停掉", async () => {
    pdf.open = () => Promise.reject(new Error("worker gone"));
    const first = show();
    await vi.waitFor(() => expect(first.error()).toBe("worker gone"));
    pdf.open = () => new Pdf([[line("字", 700)]]);
    first.dispose();
    const again = show();
    await vi.waitFor(() => expect(again.loaded()).toBe(true));
    expect(pdf.used).toEqual([0, 1]);
    expect(pdf.threads.map((each) => each.stopped)).toEqual([true, false]);
    again.dispose();
});

it("打开过的、很快就关掉的，线程留着给下一份用", async () => {
    const first = show();
    await vi.waitFor(() => expect(first.loaded()).toBe(true));
    first.dispose();
    pdf.open = never;
    show().dispose();
    show().dispose();
    await settle();
    expect(pdf.used).toEqual([0, 0, 0]);
    expect(pdf.threads.map((each) => each.stopped)).toEqual([false]);
});

it("一直没有回音的线程换掉，但不连累还在用它的另一份", async () => {
    vi.useFakeTimers();
    const good = openPdf("/a.pdf", "original");
    await good.promise;
    pdf.open = never;
    const hung = openPdf("/b.pdf", "original");
    await vi.advanceTimersByTimeAsync(11_000);
    hung.close(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(pdf.threads[0].stopped).toBe(false);
    openPdf("/b.pdf", "original");
    expect(pdf.used).toEqual([0, 0, 1]);
    good.close(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(pdf.threads.map((each) => each.stopped)).toEqual([true, false]);
});
