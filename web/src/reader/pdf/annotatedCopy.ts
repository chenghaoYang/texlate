// 没露出来过的那一栏还没有打开 PDF，标着的高亮也照样能下载：
// 在后台打开那份文件，把存着的放上去，写成一份就关掉。

import { DownloadManager, EventBus } from "pdfjs-dist/web/pdf_viewer.mjs";
import type { DocId } from "../logic/alignment";
import { openPdf } from "./openPdf";
import { keepHighlights, type HighlightShelf } from "./pdfHighlights";

export async function saveAnnotatedCopy(on: {
    url: string;
    side: DocId;
    version: string;
    shelf: HighlightShelf;
    filename: string;
    onLost(count: number): void;
}): Promise<void> {
    const file = openPdf(on.url, on.side);
    let failed = true;
    let leave = () => {};
    try {
        const doc = await file.promise;
        await new Promise<void>((placed) => {
            leave = keepHighlights({
                ...on,
                doc,
                bus: new EventBus(),
                pages: () => [],
                onCount: () => {},
                onPlaced: placed,
            });
        });
        const data = (await doc.saveDocument()).slice(0);
        new DownloadManager().downloadData(
            data,
            on.filename,
            "application/pdf",
        );
        failed = false;
    } finally {
        leave();
        file.close(failed);
    }
}
