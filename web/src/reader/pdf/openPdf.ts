// 打开一份 PDF。左右各留一条解析线程，换一篇论文接着用，不必每次重新启动；
// 不答话的线程换掉，否则点「重试」、重新打开都还是交给它，只有刷新页面才好。

import { getDocument, PDFWorker, type PDFDocumentProxy } from "pdfjs-dist";
import { PDF_ASSETS } from "../../pdfAssets";
import type { DocId } from "../logic/alignment";
import { PdfCanvases } from "./pdfTheme";

/** 过了这么久文件还没打开，就不指望这条线程了 */
const STUCK_MS = 10_000;
/** 停掉线程之前，等它收尾最多等这么久 */
const LAST_WORDS_MS = 1_000;

interface Thread {
    worker: PDFWorker;
    /** 正在用它的有几份 */
    users: number;
}
const threads: Partial<Record<DocId, Thread>> = {};

export interface OpenedPdf {
    promise: Promise<PDFDocumentProxy>;
    /** `failed`：没打开成，或者打开以后出了错 */
    close(failed: boolean): void;
}

export function openPdf(url: string, side: DocId): OpenedPdf {
    const thread = (threads[side] ??= { worker: new PDFWorker(), users: 0 });
    thread.users++;
    const since = Date.now();
    let arrived = false;
    const task = getDocument({
        url,
        worker: thread.worker,
        enableHWA: true,
        ...PDF_ASSETS,
        CanvasFactory: PdfCanvases,
    });
    void task.promise.then(
        () => (arrived = true),
        () => undefined,
    );

    return {
        promise: task.promise,
        close(failed) {
            const stuck = !arrived && Date.now() - since > STUCK_MS;
            if ((failed || stuck) && threads[side] === thread)
                delete threads[side];
            void Promise.race([
                task.destroy().catch(() => undefined),
                new Promise((next) => setTimeout(next, LAST_WORDS_MS)),
            ]).then(() => {
                // 换下来的线程，等别的几份也用完再停
                if (--thread.users === 0 && threads[side] !== thread)
                    thread.worker.destroy();
            });
        },
    };
}

export function resetPdfWorkersForTest(): void {
    delete threads.original;
    delete threads.translated;
}
