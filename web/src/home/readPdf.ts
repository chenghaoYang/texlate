// 在浏览器里读 PDF 的第一页：画出首页，认出题目。这个文件带着 pdf.js，只在真有 PDF 时加载。

import { getDocument, type PDFPageProxy } from "pdfjs-dist";
import { parseArxivId } from "../arxivId";
import { PDF_ASSETS } from "../pdfAssets";
import type { Found } from "./face";

/** 首页图的宽度，像素：够在最大的那张纸上看清 */
const WIDTH = 900;

/** 页上的一小段字：文字、位置、字号与是否横排 */
export interface Run {
    str: string;
    /** PDF 的变换矩阵：前两个数是横向的大小与倾斜，后两个是位置，y 从页底往上 */
    transform: number[];
}

const sizeOf = ({ transform: [a, b] }: Run): number => Math.hypot(a, b);
const upright = ({ transform: [a, b] }: Run): boolean =>
    Math.abs(b) < Math.abs(a) * 0.1;

/** arXiv 在每份 PDF 左侧竖着印的编号 */
const STAMP = /arXiv:\s*(\S+)/i;

export function stampOf(runs: readonly Run[]): string | undefined {
    const text = runs
        .filter((run) => !upright(run))
        .map(({ str }) => str)
        .join(" ");
    return parseArxivId(STAMP.exec(text)?.[1] ?? "") ?? undefined;
}

/** 题目：上半页里字号最大的那几行。只有一两个字的多半是刊物标志，跳过 */
export function headlineOf(runs: readonly Run[], height: number): string {
    const lines = runs.filter(
        (run) =>
            run.str.trim() && upright(run) && run.transform[5] > height * 0.45,
    );
    const sizes = [...new Set(lines.map((run) => Math.round(sizeOf(run))))];
    for (const size of sizes.sort((a, b) => b - a)) {
        const text = lines
            .filter((run) => Math.abs(sizeOf(run) - size) < 0.8)
            .map(({ str }) => str)
            .join(" ")
            .replace(/\s+/g, " ")
            .trim();
        if (text.length > 8) return text.slice(0, 300);
    }
    return "";
}

/** 排版软件常把文件名当题目写进属性里 */
const FILENAME = /\.(?:pdf|tex|dvi|docx?|indd)$|^(?:untitled|microsoft word)/i;

async function draw(page: PDFPageProxy): Promise<string> {
    const { width } = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: WIDTH / width });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    await page.render({ canvas, viewport }).promise;
    const image = await new Promise<Blob | null>((done) =>
        canvas.toBlob(done, "image/png"),
    );
    canvas.width = canvas.height = 0;
    return image ? URL.createObjectURL(image) : "";
}

export async function readPdf(data: ArrayBuffer): Promise<Found> {
    const loading = getDocument({ data: new Uint8Array(data), ...PDF_ASSETS });
    let cover: Promise<string> | undefined;
    try {
        const pdf = await loading.promise;
        const page = await pdf.getPage(1);
        // pdf.js 一帧画一点，窗口被挡住时就停在那里；字先读出来，不等它
        cover = draw(page).catch(() => "");
        const [{ items }, info] = await Promise.all([
            page.getTextContent(),
            pdf.getMetadata().then(
                (meta) => meta.info as { Title?: string; Author?: string },
                () => undefined,
            ),
        ]);
        const runs = items.filter((item) => "str" in item) as Run[];
        const { height } = page.getViewport({ scale: 1 });
        const written = info?.Title?.trim() ?? "";
        return {
            title:
                (!FILENAME.test(written) && written) ||
                headlineOf(runs, height),
            authors: (info?.Author ?? "")
                .split(/;\s*|,\s*(?=\S+\s)/)
                .map((name) => name.trim())
                .filter(Boolean),
            pages: pdf.numPages,
            cover,
            arxivId: stampOf(runs),
        };
    } finally {
        void Promise.resolve(cover).then(() => loading.destroy());
    }
}
