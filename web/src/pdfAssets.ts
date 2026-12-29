// 打开 PDF 要用的几样东西，都随应用附带：解析线程、字符映射、标准字体与图像解码。
// 阅读器与翻译页共用；引入这个文件就会带上 pdf.js，用不到 PDF 的页面不要静态引入。

import { GlobalWorkerOptions } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = workerUrl;

/** 与 getDocument 的参数合在一起用 */
export const PDF_ASSETS = {
    cMapUrl: "/pdfjs/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/pdfjs/standard_fonts/",
    wasmUrl: "/pdfjs/wasm/",
} as const;
