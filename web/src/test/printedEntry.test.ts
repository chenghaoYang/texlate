// 从 PDF 里读一条文献：落点在首行上方，不能把上一条的末行当成这一条。

import { describe, expect, it } from "vitest";
import type { PdfDocLike } from "../reader/cite/citations";
import { printedEntry } from "../reader/cite/printedEntry";

const PAGE = { num: 7, gen: 0 };
type Text = [str: string, x: number, y: number, width?: number];

/** 一页文字，加上每条文献的落点 */
function pdf(texts: Text[], dests: Record<string, [x: number, y: number]>) {
    const all = new Map<string, unknown[]>(
        Object.entries(dests).map(([key, [x, y]]) => [
            `cite.${key}`,
            [{ ...PAGE }, { name: "XYZ" }, x, y, null],
        ]),
    );
    return {
        getDestination: async (name: string) => all.get(name) ?? null,
        getDestinations: async () => all,
        getPageIndex: async () => 0,
        getPage: async () => ({
            getTextContent: async () => ({
                items: texts.map(([str, x, y, width = str.length * 5]) => ({
                    str,
                    width,
                    transform: [10, 0, 0, 10, x, y],
                })),
            }),
        }),
    } as unknown as PdfDocLike;
}

describe("从 PDF 里读一条文献", () => {
    /** 每条之间没有空隙，落点和上一条的末行一样高 */
    const tight: Text[] = [
        ["C. Snell, J. Lee. Scaling test-time compute.", 62, 340],
        ["arXiv:2408.03314, 2024.", 73, 326.5],
        ["G. Starace, O. Jaffe. PaperBench: Evaluating AI’s", 62, 313],
        ["ability to replicate research. ICML, 2025.", 73, 299.5],
        ["M. Tian, L. Gao. SciCode. NeurIPS, 2024.", 62, 286],
    ];
    const above = {
        snell: [35, 353.5],
        starace: [35, 326.5],
        tian: [35, 299.5],
    } satisfies Record<string, [number, number]>;

    it("取落点下面的那一条，不带上一条的末行，也不带下一条", async () => {
        const doc = pdf(tight, above);
        expect((await printedEntry(doc, "cite.starace"))?.text).toBe(
            "G. Starace, O. Jaffe. PaperBench: Evaluating AI’s ability to replicate research. ICML, 2025.",
        );
        expect((await printedEntry(doc, "cite.tian"))?.text).toBe(
            "M. Tian, L. Gao. SciCode. NeurIPS, 2024.",
        );
    });

    it("双栏时只读落点所在的那一栏", async () => {
        const doc = pdf(
            [
                ["[1] A. Left. First paper.", 50, 700],
                ["Venue, 2020.", 66, 689],
                ["[8] B. Right. Another paper.", 317, 700],
                ["Elsewhere, 2021.", 333, 689],
            ],
            { left: [50, 711], right: [317, 711] },
        );
        expect(await printedEntry(doc, "cite.left")).toEqual({
            label: "[1]",
            text: "A. Left. First paper. Venue, 2020.",
        });
        expect(await printedEntry(doc, "cite.right")).toEqual({
            label: "[8]",
            text: "B. Right. Another paper. Elsewhere, 2021.",
        });
    });

    it("换字体的地方不丢空格，行尾断开的词接起来", async () => {
        const doc = pdf(
            [
                ["N. Shinn. Reflexion: verbal rein-", 62, 700, 160],
                ["forcement learning.", 73, 687, 90],
                [" ", 163, 687, 3],
                ["Advances in NeurIPS", 166, 687, 90],
                [", 2023.", 256, 687, 30],
            ],
            { shinn: [35, 713] },
        );
        expect((await printedEntry(doc, "cite.shinn"))?.text).toBe(
            "N. Shinn. Reflexion: verbal reinforcement learning. Advances in NeurIPS, 2023.",
        );
    });

    it("页上最后一条收到段距变大的地方为止，不带页码", async () => {
        const doc = pdf(
            [
                ["Z. Last. The final entry of the", 62, 120],
                ["page, 2025.", 73, 106.5],
                ["16", 300, 60],
                ["Preprint. Under review.", 62, 60],
            ],
            { last: [35, 133.5] },
        );
        expect((await printedEntry(doc, "cite.last"))?.text).toBe(
            "Z. Last. The final entry of the page, 2025.",
        );
    });

    it("落点没有抬高的 PDF，和落点一样高的就是首行", async () => {
        const doc = pdf(
            [
                ["[1] Smith, J. Title of the work.", 60, 700],
                ["Journal, 2024.", 78, 686],
                ["[2] Next entry starts here.", 60, 672],
            ],
            { smith: [60, 700], next: [60, 672] },
        );
        expect(await printedEntry(doc, "cite.smith")).toEqual({
            label: "[1]",
            text: "Smith, J. Title of the work. Journal, 2024.",
        });
    });

    it("没有这个落点，或者落点附近没有字，就说没有", async () => {
        const doc = pdf(tight, { far: [35, 900] });
        expect(await printedEntry(doc, "cite.nobody")).toBeNull();
        expect(await printedEntry(doc, "cite.far")).toBeNull();
    });
});
