import { describe, expect, it } from "vitest";
import type { Art } from "../api/client";
import { compose, levelsFor } from "../art/compose";
import {
    blockLch,
    companionHue,
    paperLch,
    paperPalette,
    toLinearP3,
    type Scheme,
} from "../art/paper";

const MOTIFS: Art["motif"][] = [
    "bloom",
    "circuit",
    "field",
    "lattice",
    "orbit",
    "strata",
    "terrain",
    "wave",
];
const HUES = [255, 45, 165, 85, 350, 145, 295, 25];
const SCHEMES: Scheme[] = ["light", "dark"];
const card = { width: 818, height: 534, plate: 0.36 };

const luminance = (lch: readonly [number, number, number]) => {
    const [r, g, b] = toLinearP3(lch).map((v) => Math.min(1, Math.max(0, v)));
    return 0.2289746 * r + 0.6917385 * g + 0.0792869 * b;
};
const contrast = (a: number, b: number) =>
    (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const parse = (color: string) =>
    color.match(/[\d.]+/g)!.map(Number) as [number, number, number];

describe("剪纸封面的形状", () => {
    it("同样的参数总是剪出同一张", () => {
        for (const motif of MOTIFS) {
            const art = { motif, hue: 255, seed: 20261229 };
            expect(compose(art, card).sheets).toEqual(
                compose({ ...art }, { ...card }).sheets,
            );
        }
    });

    it("换一个种子就是另一张，但图案不变", () => {
        for (const motif of MOTIFS) {
            const cut = (seed: number) =>
                JSON.stringify(compose({ motif, hue: 45, seed }, card).sheets);
            expect(cut(1)).not.toBe(cut(2));
        }
    });

    it("八种图案在任何尺寸和种子下都只含有限的坐标", () => {
        for (const motif of MOTIFS)
            for (const [width, height, plate] of [
                [34, 44, 0.42],
                [46, 60, 0],
                [357, 476, 0.45],
                [1200, 420, 0.5],
                [560, 746, 0],
            ])
                for (let seed = 0; seed < 25; seed++) {
                    const art = { motif, hue: 165, seed: seed * 7919 };
                    const { sheets, focus } = compose(art, {
                        width,
                        height,
                        plate,
                    });
                    expect(sheets.length).toBeGreaterThan(2);
                    expect(focus.every(Number.isFinite)).toBe(true);
                    for (const { solid, cut = [] } of sheets)
                        expect([...solid, ...cut].join("")).not.toMatch(
                            /NaN|Infinity|undefined/,
                        );
                }
    });

    it("最前一层纸在文字区保持完整", () => {
        // 从路径里取出所有坐标，凡是剪掉的部分都不得低于文字区上缘太多
        for (const motif of ["orbit", "lattice", "strata", "circuit"] as const)
            for (let seed = 0; seed < 20; seed++) {
                const picture = compose({ motif, hue: 25, seed }, card);
                const front = picture.sheets
                    .filter((sheet) => sheet.depth === 1)
                    .pop()!;
                for (const d of front.cut ?? [])
                    for (const [, x, y] of d.matchAll(
                        /[ML](-?[\d.]+) (-?[\d.]+)/g,
                    ))
                        if (+x > 0 && +x < picture.w)
                            expect(+y).toBeLessThan(picture.open + 6);
            }
    });

    it("文字在左边时，盖住左边的那张纸从上到下没有缺口", () => {
        for (const motif of MOTIFS)
            for (let seed = 0; seed < 12; seed++) {
                const { sheets } = compose(
                    { motif, hue: 25, seed },
                    { width: 1128, height: 440, plate: 0.4, beside: true },
                );
                const front = sheets[sheets.length - 1];
                expect(front.depth).toBe(1);
                expect(front.cut).toBeUndefined();
                // 图案从 0 开始，右缘只能盖过去，不能露出后面
                const [, top, bottom] =
                    /L(-?[\d.]+) .*? (-?[\d.]+) [\d.]+L/.exec(front.solid[0])!;
                expect(+top).toBeGreaterThan(-2);
                expect(+bottom).toBeGreaterThan(-2);
            }
    });

    it("尺寸越小层数越少", () => {
        expect([34, 64, 150, 300, 534].map(levelsFor)).toEqual([3, 4, 5, 6, 7]);
        const layers = (size: number) =>
            compose(
                { motif: "wave", hue: 165, seed: 3 },
                { width: size, height: size, plate: 0 },
            ).sheets.length;
        expect(layers(34)).toBeLessThan(layers(534));
    });
});

describe("纸张配色", () => {
    it("每一层都在 P3 色域里，浏览器不会把颜色截偏", () => {
        for (const scheme of SCHEMES)
            for (let hue = 0; hue < 360; hue += 5)
                for (let depth = 0; depth <= 1; depth += 0.1)
                    for (const v of toLinearP3(paperLch(hue, depth, scheme))) {
                        expect(v).toBeGreaterThan(-0.002);
                        expect(v).toBeLessThan(1.002);
                    }
    });

    it("浅色越往前越亮，深色越往里越亮", () => {
        for (const hue of HUES) {
            const steps = (scheme: Scheme) =>
                [0, 0.2, 0.4, 0.6, 0.8, 1].map(
                    (depth) => paperLch(hue, depth, scheme)[0],
                );
            const day = steps("light");
            const night = steps("dark");
            expect(day).toEqual([...day].sort((a, b) => a - b));
            expect(night).toEqual([...night].sort((a, b) => b - a));
        }
    });

    it("印在最前一层上的标题与说明都看得清", () => {
        for (const scheme of SCHEMES)
            for (let hue = 0; hue < 360; hue += 5) {
                const paper = luminance(paperLch(hue, 1, scheme));
                const { ink, inkSoft } = paperPalette(hue, scheme);
                expect(
                    contrast(paper, luminance(parse(ink))),
                ).toBeGreaterThanOrEqual(7);
                expect(
                    contrast(paper, luminance(parse(inkSoft))),
                ).toBeGreaterThanOrEqual(4.5);
            }
    });

    it("印在色纸上的浅色字也看得清", () => {
        for (const scheme of SCHEMES)
            for (let hue = 0; hue < 360; hue += 5) {
                const paper = luminance(blockLch(hue, scheme));
                const { blockInk, blockInkSoft } = paperPalette(hue, scheme);
                expect(
                    contrast(paper, luminance(parse(blockInk))),
                ).toBeGreaterThanOrEqual(5.5);
                expect(
                    contrast(paper, luminance(parse(blockInkSoft))),
                ).toBeGreaterThanOrEqual(4.5);
            }
    });

    it("点睛色与主色相拉得开", () => {
        for (let hue = 0; hue < 360; hue += 5) {
            const gap = Math.abs(((companionHue(hue) - hue + 540) % 360) - 180);
            expect(gap).toBeGreaterThan(30);
        }
    });
});
