import { describe, expect, it } from "vitest";
import type { Art } from "../api/client";
import { compose, levelsFor, type Frame } from "../art/compose";
import { CUTS, designOf, toneOf } from "../art/look";
import {
    blockLch,
    matchOf,
    paperLch,
    paperPalette,
    toLinearP3,
    TONES,
    type Scheme,
} from "../art/paper";
import { dice } from "../art/random";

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
/** 书架上的一本：题目印在上半张 */
const shelved: Frame = { width: 170, height: 220, plate: 0.46, at: "top" };

/** 每种图案的每一种剪法 */
const DESIGNS = MOTIFS.flatMap((motif) =>
    CUTS[motif].map((design) => ({ motif, design })),
);
/** 路径经过的点；二次曲线的控制点不在线上，不算 */
const points = (path: string) =>
    [...path.matchAll(/[MLQ]([-\d. ]+)/g)].map(([, numbers]) =>
        numbers.trim().split(" ").slice(-2).map(Number),
    );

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

    it("每种剪法在任何尺寸、种子和文字位置下都只含有限的坐标", () => {
        const frames: Frame[] = [
            { width: 34, height: 44, plate: 0.42 },
            { width: 46, height: 60, plate: 0 },
            { width: 357, height: 476, plate: 0.45 },
            { width: 1200, height: 420, plate: 0.5 },
            { width: 1128, height: 440, plate: 0.4, at: "left" },
            { width: 560, height: 746, plate: 0 },
            shelved,
        ];
        // 每种尺寸换四个种子，合起来试得多，又不用每种都试一遍
        const tries = DESIGNS.flatMap(({ motif, design }) =>
            frames.flatMap((frame, i) =>
                [0, 1, 2, 3].map((round) => {
                    const seed = (round * frames.length + i) * 7919;
                    const art = { motif, hue: 165, seed };
                    return { frame, ...art, ...compose(art, frame, design) };
                }),
            ),
        );
        const broken = tries.filter(
            ({ sheets, focus }) =>
                sheets.length < 3 ||
                !focus.every(Number.isFinite) ||
                sheets.some(({ solid, cut = [] }) =>
                    /NaN|Infinity|undefined/.test([...solid, ...cut].join("")),
                ),
        );
        expect(
            broken.map(({ motif, seed, frame }) => [motif, seed, frame]),
        ).toEqual([]);
    });

    it("最前一层纸在文字区保持完整", () => {
        // 从路径里取出所有坐标，凡是剪掉的部分都不得伸进文字区太多
        for (const frame of [card, shelved])
            for (const { motif, design } of DESIGNS)
                for (let seed = 0; seed < 8; seed++) {
                    const art = { motif, hue: 25, seed };
                    const { sheets, open, w } = compose(art, frame, design);
                    const top = sheets.findLastIndex(
                        ({ depth }) => depth === 1,
                    );
                    // 压在最前一层上面的小件同样要避开文字
                    const loose = sheets
                        .slice(top + 1)
                        .flatMap(({ solid }) => solid);
                    const lowest = [...(sheets[top].cut ?? []), ...loose]
                        .flatMap(points)
                        .filter(([x]) => x > 0 && x < w)
                        .reduce((low, [, y]) => Math.max(low, y), 0);
                    expect(lowest).toBeLessThan(open + 6);
                }
    });

    it("站着的柱子不论文字在哪边，脚都在下面", () => {
        const bars = CUTS.strata[3];
        /** 每根柱子剪口的上下两端，换算到屏幕上 */
        const columns = (frame: Frame) => {
            const { sheets, h } = compose(
                { motif: "strata", hue: 85, seed: 11 },
                frame,
                bars,
            );
            return sheets[sheets.length - 1].cut!.map((d) => {
                const ys = points(d).map(([, y]) =>
                    frame.at === "top" ? h - y : y,
                );
                return { head: Math.min(...ys), foot: Math.max(...ys) };
            });
        };
        for (const frame of [card, shelved]) {
            const all = columns(frame);
            expect(new Set(all.map(({ foot }) => foot)).size).toBe(1);
            expect(new Set(all.map(({ head }) => head)).size).toBeGreaterThan(
                3,
            );
        }
    });

    it("文字在左边时，盖住左边的那张纸从上到下没有缺口", () => {
        for (const motif of MOTIFS)
            for (let seed = 0; seed < 12; seed++) {
                const { sheets } = compose(
                    { motif, hue: 25, seed },
                    { width: 1128, height: 440, plate: 0.4, at: "left" },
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

describe("论文的封面", () => {
    /** 真实的种子是论文编号的校验值，各个二进制位都很乱 */
    const seeds = () => {
        const roll = dice(20261230);
        return Array.from({ length: 600 }, () => Math.floor(roll() * 2 ** 32));
    };

    it("同一个主题的论文用得到每一种剪法和每一种纸，机会大致均等", () => {
        for (const motif of MOTIFS) {
            const covers = seeds().map((seed) => ({ motif, hue: 85, seed }));
            for (const design of CUTS[motif]) {
                const share =
                    covers.filter((art) => designOf(art) === design).length /
                    covers.length;
                expect(share).toBeGreaterThan(0.7 / CUTS[motif].length);
            }
            for (const tone of TONES)
                expect(
                    covers.filter((art) => toneOf(art) === tone).length,
                ).toBeGreaterThan(100);
        }
    });

    it("只看论文自己，与颜色和放在哪里无关", () => {
        for (const seed of seeds().slice(0, 50)) {
            const art: Art = { motif: "wave", hue: 165, seed };
            expect(designOf({ ...art, hue: 25 })).toBe(designOf(art));
            expect(toneOf({ ...art, hue: 25 })).toBe(toneOf(art));
        }
    });
});

describe("纸张配色", () => {
    it("每一层都在 P3 色域里，浏览器不会把颜色截偏", () => {
        for (const scheme of SCHEMES)
            for (const tone of TONES)
                for (let hue = 0; hue < 360; hue += 5)
                    for (let depth = 0; depth <= 1; depth += 0.1)
                        for (const v of toLinearP3(
                            paperLch(hue, depth, scheme, tone),
                        )) {
                            expect(v).toBeGreaterThan(-0.002);
                            expect(v).toBeLessThan(1.002);
                        }
    });

    it("浅色越往前越亮，深色和深色纸越往里越亮", () => {
        for (const hue of HUES) {
            const steps = (scheme: Scheme, tone: (typeof TONES)[number]) =>
                [0, 0.2, 0.4, 0.6, 0.8, 1].map(
                    (depth) => paperLch(hue, depth, scheme, tone)[0],
                );
            for (const day of [steps("light", "white"), steps("light", "tint")])
                expect(day).toEqual([...day].sort((a, b) => a - b));
            for (const night of [
                steps("dark", "white"),
                steps("dark", "tint"),
                steps("dark", "solid"),
                steps("light", "solid"),
            ])
                expect(night).toEqual([...night].sort((a, b) => b - a));
        }
    });

    it("没染色的纸只有明暗，不论将来染成哪种颜色", () => {
        for (const scheme of SCHEMES) {
            const looks = HUES.map((hue) => {
                const { sheet, accent, shadow } = paperPalette(
                    hue,
                    scheme,
                    "plain",
                );
                return [sheet(0), sheet(0.5), sheet(1), accent(), shadow];
            });
            expect(new Set(looks.map(String)).size).toBe(1);
            for (const depth of [0, 0.5, 1])
                expect(paperLch(255, depth, scheme, "plain")[1]).toBeLessThan(
                    0.01,
                );
        }
    });

    it("印在最前一层上的标题与说明都看得清，换哪种纸都一样", () => {
        for (const scheme of SCHEMES)
            for (const tone of TONES)
                for (let hue = 0; hue < 360; hue += 5) {
                    const paper = luminance(paperLch(hue, 1, scheme, tone));
                    const { ink, inkSoft } = paperPalette(hue, scheme, tone);
                    expect(
                        contrast(paper, luminance(parse(ink))),
                    ).toBeGreaterThanOrEqual(tone === "solid" ? 5.5 : 7);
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
            const gap = ((matchOf(hue).accent - hue + 540) % 360) - 180;
            expect(Math.abs(gap)).toBeGreaterThan(30);
        }
    });
});
