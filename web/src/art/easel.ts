// 画架：静止时整幅画是一张画布；拆开后每层纸各占一张，按深浅错动几个像素。
// 只在指针停留或缓慢漂移时拆开，用完就合上，不长期占显存。

import type { Art } from "../api/client";
import { compose, type Frame } from "./compose";
import { paperPalette, type Scheme, type Tone } from "./paper";
import { blank, brush, lay, texture, type Table } from "./press";
import type { Composition, Design } from "./scene";

export interface Subject {
    art: Art;
    frame: Frame;
    scheme: Scheme;
    tone: Tone;
    /** 不用主题图案，换一种剪法 */
    design?: Design;
    /** 每个 CSS 像素画几个点 */
    density: number;
}

/** 最里一层错动的最大距离，CSS 像素 */
const SWAY = 7;

export function easel(canvas: HTMLCanvasElement) {
    let subject: Subject | undefined;
    let picture: Composition | undefined;
    let layers: HTMLCanvasElement[] | undefined;

    const table = (pad: number): Table => {
        const { density } = subject!;
        const { width, height, plate, at } = subject!.frame;
        const short = Math.min(width, height);
        return {
            width: Math.round(width * density) + pad * 2,
            height: Math.round(height * density) + pad * 2,
            unit: (short / 100) * density,
            pad,
            left: at === "left" ? width * plate * density : 0,
            flip: at === "top",
            rim: Math.min(1.1, Math.max(0.5, short * 0.0016)) * density,
        };
    };
    /** 颗粒只给看得清纸面的尺寸 */
    const finish = (g: CanvasRenderingContext2D) => {
        const { width, height } = subject!.frame;
        if (Math.min(width, height) >= 90)
            texture(g, canvas.width, canvas.height);
    };

    const close = () => {
        for (const layer of layers ?? []) layer.width = layer.height = 0;
        layers = undefined;
    };

    const paint = (next: Subject) => {
        close();
        subject = next;
        picture = compose(next.art, next.frame, next.design);
        const flat = table(0);
        canvas.width = flat.width;
        canvas.height = flat.height;
        const g = brush(canvas);
        const colors = paperPalette(next.art.hue, next.scheme, next.tone);
        for (const sheet of picture.sheets)
            lay(g, sheet, flat, colors, picture.focus, next.scheme);
        finish(g);
    };

    const open = () => {
        if (!subject || !picture || layers) return;
        const { art, scheme, tone, density } = subject;
        const colors = paperPalette(art.hue, scheme, tone);
        const roomy = table(Math.ceil(SWAY * density) + 2);
        layers = [];
        let g: CanvasRenderingContext2D | undefined;
        for (const sheet of picture.sheets) {
            if (!g || !sheet.rests) {
                const layer = blank(roomy.width, roomy.height);
                layers.push(layer);
                g = brush(layer);
            }
            lay(g, sheet, roomy, colors, picture.focus, scheme);
        }
    };

    /** x、y 在 −1 到 1 之间。最前一层不动，越往里动得越多，像在看一只有深度的盒子 */
    const sway = (x: number, y: number) => {
        open();
        if (!subject || !layers) return;
        const g = brush(canvas);
        const reach = SWAY * subject.density;
        const pad = Math.ceil(reach) + 2;
        layers.forEach((layer, i) => {
            const deep = 1 - i / Math.max(1, layers!.length - 1);
            g.drawImage(layer, x * reach * deep - pad, y * reach * deep - pad);
        });
        finish(g);
    };

    return {
        paint,
        sway,
        close,
        dispose() {
            close();
            canvas.width = canvas.height = 0;
        },
    };
}
