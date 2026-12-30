// 岛屿的纸色：与剪纸封面同一套配色，从海岸的浅纸到山顶的深纸。
// 画布用 Display P3，与 CSS 里 oklch() 写出的颜色一致。

import { paperLch, toLinearP3, type Scheme } from "../../../art/paper";

/** 0 到 1 的 Display P3 分量 */
export type Rgb = readonly [number, number, number];

/** 一座岛最多叠几层纸 */
export const LAYERS = 6;

const encode = (v: number): number => {
    const x = Math.min(1, Math.max(0, v));
    return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
};

const rgb = (lch: readonly [number, number, number]): Rgb => {
    const [r, g, b] = toLinearP3(lch);
    return [encode(r), encode(g), encode(b)];
};

export interface Tones {
    /** 从海岸到山顶 */
    layers: Rgb[];
    /** 论文点 */
    dot: Rgb;
}

/** 每高一层，纸在封面配色里往里退多少 */
const STEP = 0.092;

export const tonesOf = (hue: number, scheme: Scheme): Tones => ({
    layers: Array.from({ length: LAYERS }, (_, i) =>
        rgb(paperLch(hue, 1 - i * STEP, scheme)),
    ),
    dot: rgb(
        scheme === "dark" ? [0.94, 0.04, hue] : paperLch(hue, 0.13, scheme),
    ),
});

let probe: CanvasRenderingContext2D | null | undefined;

/** 把 CSS 颜色读成画布分量 */
export function readColor(css: string): Rgb {
    probe ??= document.createElement("canvas").getContext("2d", {
        colorSpace: "display-p3",
        willReadFrequently: true,
    });
    if (!probe) return [0.5, 0.5, 0.5];
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = css;
    probe.fillRect(0, 0, 1, 1);
    const [r, g, b] = probe.getImageData(0, 0, 1, 1, {
        colorSpace: "display-p3",
    }).data;
    return [r / 255, g / 255, b / 255];
}
