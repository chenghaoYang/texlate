// 论文原图的样例：用 SVG 现画几张像论文里那样的白底图，数字都是编的。

import type { PaperFigure } from "../src/api/types.ts";

const INK = "#222";
const text = (x: number, y: number, body: string, more = "") =>
    `<text x="${x}" y="${y}" font-family="Times New Roman, serif" font-size="15" fill="${INK}" ${more}>${body}</text>`;
const rect = (x: number, y: number, w: number, h: number, more: string) =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" ${more}/>`;
const picture = (width: number, height: number, body: string) => ({
    url: `data:image/svg+xml,${encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`,
    )}`,
    width,
    height,
});

const axes = (w: number, h: number) =>
    `<path d="M54 18V${h - 44}H${w - 14}" fill="none" stroke="${INK}"/>`;

/** 难度五级、预算比例的横条 */
function overview() {
    const levels = [0.12, 0.28, 0.5, 0.74, 0.92];
    const bars = levels
        .map((share, i) => {
            const y = 40 + i * 56;
            return (
                text(18, y + 21, `Level ${i + 1}`) +
                rect(92, y, 560 * share, 32, 'fill="#4e79a7"') +
                rect(
                    92 + 560 * share,
                    y,
                    560 * (1 - share),
                    32,
                    'fill="#f0a35e"',
                ) +
                text(664, y + 21, `${Math.round(share * 100)}%`)
            );
        })
        .join("");
    return picture(
        720,
        350,
        rect(0, 0, 720, 350, 'fill="#fff"') +
            bars +
            text(92, 336, "parallel samples") +
            text(652, 336, "sequential revisions", 'text-anchor="end"'),
    );
}

/** 一块带图例的折线小图 */
function panel(title: string, bend: number) {
    const [w, h] = [360, 260];
    const curve = (lift: number, color: string) =>
        `<path d="M${Array.from({ length: 20 }, (_, i) => {
            const t = i / 19;
            const y = (1 - Math.exp(-t * bend)) * lift;
            return `${(54 + t * (w - 80)).toFixed(1)} ${(h - 50 - y * 170).toFixed(1)}`;
        }).join("L")}" fill="none" stroke="${color}" stroke-width="2.5"/>`;
    return picture(
        w,
        h,
        rect(0, 0, w, h, 'fill="#fff"') +
            axes(w, h) +
            curve(0.95, "#4e79a7") +
            curve(0.7, "#e15759") +
            curve(0.45, "#59a14f") +
            text(w / 2, h - 14, "samples (log)", 'text-anchor="middle"') +
            text(66, 32, title, 'font-weight="bold"'),
    );
}

export const FIGURES: PaperFigure[] = [
    {
        id: "fig-overview",
        label: "3",
        caption:
            "How the best split between parallel samples and sequential revisions changes with difficulty (example data). Harder questions favour sampling.",
        caption_zh:
            "并行采样与顺序修订的最佳比例如何随难度变化（示例数据）。题越难，越该把预算花在采样上。",
        seq: null,
        after_seq: null,
        images: [overview()],
    },
    {
        id: "fig-panels",
        label: "4",
        caption:
            "Accuracy against the number of samples $N$ for verifier accuracy $v \\in \\{0.6, 0.8, 1.0\\}$ (example data). From left to right: 3B, 8B, and 32B.",
        caption_zh:
            "准确率随采样次数 $N$ 的变化，验证器准确率 $v \\in \\{0.6, 0.8, 1.0\\}$（示例数据）。从左到右依次为 3B、8B、32B。",
        seq: null,
        after_seq: null,
        images: [panel("(a) 3B", 2), panel("(b) 8B", 4), panel("(c) 32B", 9)],
    },
];
