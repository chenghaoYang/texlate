// 真画布：jsdom 和 Node 都没有，借 pdf.js 在 Node 里用的那一套，按像素核对画面。

import { createCanvas, DOMMatrix, ImageData, Path2D } from "@napi-rs/canvas";
import { afterEach, beforeEach, vi } from "vitest";

type Draw = CanvasRenderingContext2D;

export const canvasOf = (width: number, height: number) =>
    createCanvas(width, height) as unknown as HTMLCanvasElement;

/** 这个文件里新开的画布都是真的 */
export function useRealCanvases(): void {
    beforeEach(() => {
        vi.stubGlobal("DOMMatrix", DOMMatrix);
        vi.stubGlobal("ImageData", ImageData);
        vi.stubGlobal("Path2D", Path2D);
        const make = (tag: string) => {
            if (tag !== "canvas") throw new Error(`no <${tag}> here`);
            return canvasOf(300, 150);
        };
        if (typeof document === "undefined")
            vi.stubGlobal("document", { createElement: make });
        else
            vi.spyOn(document, "createElement").mockImplementation(
                make as unknown as typeof document.createElement,
            );
    });
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });
}

/** 一张画好的图，当作位图来用 */
export function pictureOf(
    width: number,
    height: number,
    paint: (ctx: Draw) => void,
): HTMLCanvasElement {
    const canvas = canvasOf(width, height);
    paint(canvas.getContext("2d")!);
    return canvas;
}

/** 照片：处处深浅不一，没有一片平的颜色 */
export const photoOf = (width: number, height: number) =>
    pictureOf(width, height, (ctx) => {
        const image = ctx.createImageData(width, height);
        for (let i = 0; i < width * height; i++) {
            const [x, y] = [i % width, Math.floor(i / width)];
            const wave = 40 * Math.sin(x / 7) + 40 * Math.cos(y / 5);
            image.data.set(
                [
                    120 + wave,
                    100 + wave / 2 + ((x * 7) % 11),
                    90 + (y % 13),
                    255,
                ],
                i * 4,
            );
        }
        ctx.putImageData(image, 0, 0);
    });

export const pixelAt = (ctx: Draw, x: number, y: number) => [
    ...ctx.getImageData(x, y, 1, 1).data,
];
