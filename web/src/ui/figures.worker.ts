// 在后台给论文图换色，页面不会卡。

import { nightOf } from "./figureInk";

export interface FigureJob {
    id: number;
    picture: ImageBitmap;
}

/** ``night`` 为空：是照片，或者没换成 */
export interface FigureDone {
    id: number;
    night: Blob | null;
}

const easel = (width: number, height: number) =>
    new OffscreenCanvas(width, height).getContext("2d", {
        willReadFrequently: true,
    })!;

async function redraw(picture: ImageBitmap): Promise<Blob | null> {
    try {
        const sheet = nightOf(picture, easel);
        return sheet && (await sheet.canvas.convertToBlob());
    } catch {
        return null;
    } finally {
        picture.close();
    }
}

addEventListener("message", ({ data }: MessageEvent<FigureJob>) => {
    void redraw(data.picture).then((night) =>
        postMessage({ id: data.id, night } satisfies FigureDone),
    );
});
