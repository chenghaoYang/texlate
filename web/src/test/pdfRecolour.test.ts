// 让真的 pdf.js 画一页自己拼的 PDF，核对换色以后的像素。

import { getDocument, RenderingCancelledException } from "pdfjs-dist";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Inks } from "../theme/inks";
import {
    applyPdfTheme,
    keepColours,
    PdfCanvases,
    patchPdfDocument,
    type PdfDocPatchLike,
} from "../reader/pdf/pdfTheme";
import { PAPER_THEMES } from "../theme/catalog";
import { paperTheme } from "../theme/preferences";
import { canvasOf, pixelAt, useRealCanvases } from "./_canvaskit";

// Node 里要用 pdf.js 的另一份构建
vi.mock("pdfjs-dist", () => import("pdfjs-dist/legacy/build/pdf.mjs"));

useRealCanvases();

const SIZE = 100;
const PHOTO = [200, 120, 60];
/** 外面有红框的链接 */
const LINK =
    "<< /Type /Annot /Subtype /Link /Rect [10 10 30 20] /Border [0 0 1] /C [1 0 0] /A << /S /URI /URI (https://example.org) >> >>";

/**
 * 一页 100×100：黑条、红条、一张照片；``blend`` 时再叠一块正片叠底的蓝，pdf.js 就会把
 * 整页画在另一块画布上再贴过来，``grouped`` 时照片装在一个半透明的组里。
 */
function pdfOf({ blend = false, grouped = false } = {}): Uint8Array {
    const [w, h] = [32, 32];
    // 照片里相邻两点总差一点，不然会被当成色块。
    const photo = Array.from({ length: w * h }, (_, i) =>
        PHOTO.map((v) => String.fromCharCode(v + ((i * 7) % 9) - 4)).join(""),
    ).join("");
    const page = [
        "0 0 0 rg 10 80 20 10 re f",
        "1 0 0 rg 40 80 20 10 re f",
        grouped ? "/Group Do" : "q 40 0 0 40 10 10 cm /Photo Do Q",
        blend ? "/Mix gs 0 0 1 rg 70 10 20 20 re f" : "",
    ].join("\n");
    const group = "q 40 0 0 40 10 10 cm /Photo Do Q";
    const stream = (dict: string, body: string) =>
        `<< ${dict} /Length ${body.length} >>\nstream\n${body}\nendstream`;
    const objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${SIZE} ${SIZE}] /Contents 4 0 R /Annots [${LINK}] /Resources << /XObject << /Photo 5 0 R /Group 6 0 R >> /ExtGState << /Mix << /BM /Multiply >> >> >> >>`,
        stream("", page),
        stream(
            `/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8`,
            photo,
        ),
        stream(
            `/Type /XObject /Subtype /Form /BBox [0 0 ${SIZE} ${SIZE}] /Group << /S /Transparency /I true >> /Resources << /XObject << /Photo 5 0 R >> >>`,
            group,
        ),
    ];
    let file = "%PDF-1.7\n";
    const starts = objects.map((body, i) => {
        const at = file.length;
        file += `${i + 1} 0 obj\n${body}\nendobj\n`;
        return at;
    });
    const xref = file.length;
    file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (const at of starts)
        file += `${String(at).padStart(10, "0")} 00000 n \n`;
    file += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    return Uint8Array.from(file, (c) => c.charCodeAt(0));
}

async function open(data = pdfOf(), scale = 1) {
    const doc = await getDocument({
        data,
        CanvasFactory: PdfCanvases,
        verbosity: 0,
    }).promise;
    patchPdfDocument(doc as unknown as PdfDocPatchLike);
    const page = await doc.getPage(1);
    const canvas = canvasOf(SIZE * scale, SIZE * scale);
    const ctx = canvas.getContext("2d")!;
    const viewport = page.getViewport({ scale });
    return {
        ctx,
        canvas,
        page,
        start: () => page.render({ canvas, viewport }),
    };
}

async function drawn(data?: Uint8Array) {
    const { ctx, start } = await open(data);
    await start().promise;
    const at = (x: number, y: number) => pixelAt(ctx, x, y).slice(0, 3);
    return {
        corner: at(2, 2),
        black: at(20, 15),
        red: at(50, 15),
        photo: at(30, 70),
        blend: at(80, 80),
    };
}

const rgbOf = (hex: string) =>
    [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const { background, foreground } = PAPER_THEMES.night;

const near = (seen: number[], wanted: number[], by = 8) =>
    seen.forEach((v, i) =>
        expect(Math.abs(v - wanted[i]!)).toBeLessThanOrEqual(by),
    );

describe("PDF 换纸色", () => {
    beforeEach(() => void paperTheme.set("night"));

    it("不换纸色时照原样画", async () => {
        paperTheme.set("none");
        const seen = await drawn();
        expect(seen.corner).toEqual([255, 255, 255]);
        expect(seen.red).toEqual([255, 0, 0]);
        near(seen.photo, PHOTO);
    });

    it.each([
        ["普通的一页", {}],
        ["有混合效果、整页另画再贴的一页", { blend: true }],
        ["照片装在半透明组里的一页", { blend: true, grouped: true }],
    ])("%s：字换成墨色，红还是红，照片只压暗", async (_, kind) => {
        const seen = await drawn(pdfOf(kind));
        expect(seen.corner).toEqual(rgbOf(background));
        expect(seen.black).toEqual(rgbOf(foreground));
        const [r, g, b] = seen.red as [number, number, number];
        expect(r).toBeGreaterThan(Math.max(g, b) + 80);
        near(
            seen.photo,
            PHOTO.map((v) => v * 0.88),
        );
    });

    it("混合出来的颜色也换：正片叠底的蓝还是蓝", async () => {
        const { blend } = await drawn(pdfOf({ blend: true }));
        const [r, g, b] = blend as [number, number, number];
        expect(b).toBeGreaterThan(Math.max(r, g) + 60);
    });

    it("链接外面的框和页面上的红字换成同一种红", async () => {
        const border = async () => {
            const { page } = await open();
            const [link] = await page.getAnnotations();
            return [...link.borderColor];
        };
        near(await border(), (await drawn()).red, 1);
        paperTheme.set("none");
        expect(await border()).toEqual([255, 0, 0]);
    });

    it("放大一张图时可以照它原来的颜色画，关掉又跟着纸色", async () => {
        const { ctx, canvas, start } = await open();
        const red = async () => {
            await start().promise;
            return pixelAt(ctx, 50, 15).slice(0, 3);
        };
        keepColours(canvas, true);
        expect(await red()).toEqual([255, 0, 0]);
        keepColours(canvas, false);
        expect(await red()).not.toEqual([255, 0, 0]);
        expect(pixelAt(ctx, 2, 2).slice(0, 3)).toEqual(rgbOf(background));
    });

    it("还没换完色时，露出来的是一张空白的纸", async () => {
        const { ctx, start } = await open();
        const task = start();
        expect(pixelAt(ctx, 20, 15).slice(0, 3)).toEqual(rgbOf(background));
        await task.promise;
        expect(pixelAt(ctx, 20, 15).slice(0, 3)).toEqual(rgbOf(foreground));
    });

    it("画到一半取消，报 pdf.js 的取消错，不再往页面上画", async () => {
        const { ctx, start } = await open();
        const task = start();
        task.cancel();
        await expect(task.promise).rejects.toBeInstanceOf(
            RenderingCancelledException,
        );
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(pixelAt(ctx, 20, 15).slice(0, 3)).toEqual(rgbOf(background));
    });

    it("画完、正在换色时取消也一样，剩下的不再换", async () => {
        const { ctx, start } = await open(pdfOf(), 6);
        const task = start();
        const repaint = vi.spyOn(Inks.prototype, "repaint");
        repaint.mockImplementationOnce(() => task.cancel());
        await expect(task.promise).rejects.toBeInstanceOf(
            RenderingCancelledException,
        );
        expect(repaint).toHaveBeenCalledOnce();
        expect(pixelAt(ctx, 300, 590).slice(0, 3)).toEqual(rgbOf(background));
    });
});

describe("换一种纸", () => {
    it("每一页都重画，再提醒阅读器", () => {
        const reset = vi.fn();
        const update = vi.fn();
        const onThemeChanged = vi.fn();
        const pdfPage = { render: vi.fn() };
        applyPdfTheme({
            viewer: { _pages: [{ pdfPage, reset }], update },
            onThemeChanged,
        });
        expect(reset).toHaveBeenCalledWith({ keepTextLayer: true });
        expect(update).toHaveBeenCalledOnce();
        expect(onThemeChanged).toHaveBeenCalledOnce();
    });
});
