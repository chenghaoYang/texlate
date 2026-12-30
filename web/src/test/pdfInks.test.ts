import { describe, expect, it } from "vitest";
import { Inks, type Paper } from "../reader/pdf/inks";
import { PAPER_THEMES } from "../theme/catalog";

type Rgb = [number, number, number];

const rgbOf = (hex: string): Rgb => {
    const value = parseInt(hex.slice(1), 16);
    return [value >> 16, (value >> 8) & 255, value & 255];
};

/** 几个像素换成什么；照片盖住的地方另给一层透明度 */
function repaint(paper: Paper, colors: Rgb[], cover?: number[]): Rgb[] {
    const page = colors.flatMap((color) => [...color, 255]);
    const marks = cover?.flatMap((alpha) => [0, 0, 0, alpha]);
    const image = (data: number[]) =>
        ({ data: new Uint8ClampedArray(data) }) as unknown as ImageData;
    const drawn = image(page);
    new Inks(paper).repaint(drawn, marks && image(marks));
    return colors.map((_, i) => [...drawn.data.slice(i * 4, i * 4 + 3)] as Rgb);
}

const light = (rgb: Rgb) => {
    const [r, g, b] = rgb.map((v) => {
        const share = v / 255;
        return share <= 0.04045
            ? share / 12.92
            : ((share + 0.055) / 1.055) ** 2.4;
    }) as Rgb;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb) => {
    const [low, high] = [light(a), light(b)].sort((x, y) => x - y);
    return (high! + 0.05) / (low! + 0.05);
};
const hue = ([r, g, b]: Rgb) =>
    (Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b) * 180) / Math.PI;
const apart = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

const papers = Object.entries(PAPER_THEMES).map(
    ([name, { background, foreground }]) => ({ name, background, foreground }),
);
const dark = papers.filter(
    (paper) => light(rgbOf(paper.background)) < light(rgbOf(paper.foreground)),
);
const pale = papers.filter((paper) => !dark.includes(paper));

describe("给整页换纸色", () => {
    it.each(papers)("$name：白纸变成纸色，黑字变成墨色", (paper) => {
        const [white, black] = repaint(paper, [
            [255, 255, 255],
            [0, 0, 0],
        ]);
        expect(white).toEqual(rgbOf(paper.background));
        expect(black).toEqual(rgbOf(paper.foreground));
    });

    it.each(papers)("$name：灰度按比例过渡，字的边缘不断层", (paper) => {
        const greys = Array.from({ length: 256 }, (_, v): Rgb => [v, v, v]);
        const [ink, page] = [rgbOf(paper.foreground), rgbOf(paper.background)];
        repaint(paper, greys).forEach((seen, v) => {
            const share = v / 255;
            seen.forEach((channel, c) =>
                expect(
                    Math.abs(
                        channel - (ink[c]! + (page[c]! - ink[c]!) * share),
                    ),
                ).toBeLessThanOrEqual(1),
            );
        });
    });

    const colors: Rgb[] = [
        [220, 40, 40],
        [230, 130, 20],
        [30, 140, 60],
        [20, 130, 170],
        [50, 90, 220],
        [140, 60, 190],
    ];

    it.each(dark)("$name：彩色还是那个颜色，红不会变青", (paper) => {
        repaint(paper, colors).forEach((seen, i) =>
            expect(apart(hue(seen), hue(colors[i]!))).toBeLessThan(25),
        );
    });

    it.each(dark)("$name：链接和标红的字读得清", (paper) => {
        const words: Rgb[] = [
            [0, 0, 255],
            [0, 0, 139],
            [139, 0, 0],
            [0, 100, 0],
            [200, 0, 0],
        ];
        const page = rgbOf(paper.background);
        for (const seen of repaint(paper, words))
            expect(contrast(seen, page)).toBeGreaterThan(3);
    });

    it.each(dark)("$name：同一种颜色，原来越深的现在越亮", (paper) => {
        const ramp = [0.25, 0.45, 0.65, 0.85].map((share): Rgb => [
            Math.round(255 * (1 - share * 0.8)),
            Math.round(255 * (1 - share * 0.4)),
            Math.round(255 * (1 - share * 0.1)),
        ]);
        const seen = repaint(paper, ramp).map(light);
        expect(seen).toEqual([...seen].sort((a, b) => a - b));
    });

    it.each(pale)("$name：彩色跟着纸色变暖，深浅照旧", (paper) => {
        const page = rgbOf(paper.background);
        repaint(paper, colors).forEach((seen, i) => {
            expect(apart(hue(seen), hue(colors[i]!))).toBeLessThan(35);
            seen.forEach((channel, c) =>
                expect(channel).toBeLessThanOrEqual(
                    Math.max(page[c]!, colors[i]![c]!),
                ),
            );
        });
    });
});

describe("照片不换色", () => {
    const night = PAPER_THEMES.night;
    const sepia = PAPER_THEMES.sepia;
    const skin: Rgb = [210, 160, 130];

    it("深色纸上只压暗一点", () => {
        const [seen] = repaint(night, [skin], [255]);
        seen!.forEach((channel, c) => {
            expect(channel).toBeLessThan(skin[c]!);
            expect(channel).toBeGreaterThan(skin[c]! * 0.8);
        });
    });

    it("浅色纸上像印在那张纸上：照片里的白就是纸色", () => {
        const [seen] = repaint(sepia, [[255, 255, 255]], [255]);
        expect(seen).toEqual(rgbOf(sepia.background));
    });

    it("半透明的边和影子叠在新的纸色上，不留一圈白", () => {
        // 盖了一半的黑影子，原来画在白纸上，看起来是一半的灰。
        const [seen] = repaint(night, [[128, 128, 128]], [128]);
        const page = rgbOf(night.background);
        seen!.forEach((channel, c) =>
            expect(channel).toBeLessThanOrEqual(page[c]!),
        );
    });
});
