// 深色底上的论文图：画出来的换成深底浅字，照片留着原样。

import { describe, expect, it } from "vitest";
import { photosIn } from "../theme/photos";
import { nightOf } from "../ui/figureInk";
import {
    canvasOf,
    photoOf,
    pictureOf,
    pixelAt,
    useRealCanvases,
} from "./_canvaskit";

useRealCanvases();

type Draw = CanvasRenderingContext2D;
const easel = (width: number, height: number) =>
    canvasOf(width, height).getContext("2d")!;
const [W, H] = [400, 300];

/** 白纸上一条黑线、一条蓝线，再加上 ``more`` */
const chart = (more: (ctx: Draw) => void = () => undefined, ground = "#fff") =>
    pictureOf(W, H, (ctx) => {
        ctx.fillStyle = ground;
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = "#000";
        ctx.fillRect(20, 20, 360, 4);
        ctx.fillStyle = "#1f4fd8";
        ctx.fillRect(20, 270, 360, 4);
        more(ctx);
    });
const withPhoto = (x: number, y: number, w: number, h: number) =>
    chart((ctx) => ctx.drawImage(photoOf(w, h), x, y));

const rgb = (ctx: Draw, x: number, y: number) =>
    pixelAt(ctx, x, y).slice(0, 3) as [number, number, number];
const found = (picture: HTMLCanvasElement) =>
    photosIn(picture.getContext("2d")!.getImageData(0, 0, W, H));

describe("深色底上的论文图", () => {
    it("白底变成黑，黑线变亮，蓝线还是蓝", () => {
        const night = nightOf(chart(), easel)!;
        expect(rgb(night, 200, 100)).toEqual([0, 0, 0]);
        expect(Math.min(...rgb(night, 200, 22))).toBeGreaterThan(220);
        const [r, g, b] = rgb(night, 200, 272);
        expect(b).toBeGreaterThan(Math.max(r, g) + 60);
        expect(b).toBeGreaterThan(200);
    });

    it("透明底的图按放在白纸上算", () => {
        const drawn = pictureOf(W, H, (ctx) => {
            ctx.fillRect(20, 20, 360, 4);
        });
        const night = nightOf(drawn, easel)!;
        expect(rgb(night, 200, 100)).toEqual([0, 0, 0]);
        expect(Math.min(...rgb(night, 200, 22))).toBeGreaterThan(220);
    });

    it("整张是照片的不换", () => {
        expect(nightOf(photoOf(W, H), easel)).toBeNull();
    });

    it("夹在图里的照片只压暗，旁边照常换色", () => {
        const picture = withPhoto(130, 90, 144, 91);
        const night = nightOf(picture, easel)!;
        const before = rgb(picture.getContext("2d")!, 200, 130);
        rgb(night, 200, 130).forEach((v, i) =>
            expect(Math.abs(v - before[i]! * 0.88)).toBeLessThanOrEqual(1),
        );
        for (const [x, y] of [
            [126, 130],
            [277, 130],
            [200, 86],
            [200, 184],
        ] as const)
            expect(rgb(night, x, y)).toEqual([0, 0, 0]);
    });

    describe("图里本来就是深底的小图", () => {
        /** 一块圆角的黑底，里面画上 ``inside`` */
        const panel = (inside: (ctx: Draw) => void) =>
            chart((ctx) => {
                ctx.fillStyle = "#111";
                ctx.beginPath();
                ctx.roundRect(120, 90, 130, 100, 16);
                ctx.fill();
                inside(ctx);
            });

        it("有颜色的原样留着，翻成浅底会读错；圆角外面照常换", () => {
            const mask = panel((ctx) => {
                ctx.fillStyle = "#b00000";
                ctx.fillRect(160, 120, 30, 40);
            });
            const night = nightOf(mask, easel)!;
            expect(Math.max(...rgb(night, 230, 130))).toBeLessThan(20);
            const [r, g, b] = rgb(night, 175, 140);
            expect(r).toBeGreaterThan(140);
            expect(Math.max(g, b)).toBeLessThan(10);
            for (const [x, y] of [
                [121, 91],
                [248, 188],
                [100, 140],
            ] as const)
                expect(rgb(night, x, y)).toEqual([0, 0, 0]);
        });

        it("黑底白字的方框照常换，不然会和纸混成一片", () => {
            const box = panel((ctx) => {
                ctx.fillStyle = "#fff";
                ctx.font = "bold 20px sans-serif";
                ctx.fillText("Encoder", 140, 146);
            });
            const night = nightOf(box, easel)!;
            expect(Math.min(...rgb(night, 230, 110))).toBeGreaterThan(200);
        });
    });

    it("满是颜色的热力图不换，换了会把高低读反", () => {
        const heat = chart((ctx) => {
            for (let i = 0; i < 8; i++)
                for (let j = 0; j < 6; j++) {
                    ctx.fillStyle = `hsl(${i * 8} 80% ${30 + j * 9}%)`;
                    ctx.fillRect(20 + i * 45, 30 + j * 40, 45, 40);
                }
        });
        expect(nightOf(heat, easel)).toBeNull();
    });

    it("有大块黑底的图不换，黑底会变成一片亮", () => {
        const mask = chart((ctx) => {
            ctx.fillStyle = "#000";
            ctx.fillRect(40, 60, 160, 160);
        });
        expect(nightOf(mask, easel)).toBeNull();
    });
});

describe("找出图里的照片", () => {
    it.each([
        ["放在中间", 137, 93, 144, 91],
        ["贴着图的边", 0, 60, 120, 80],
        ["只有一小块", 300, 200, 40, 40],
    ])("%s：框正好在照片的边上", (_, x, y, w, h) => {
        const { boxes, loose } = found(withPhoto(x, y, w, h));
        expect(boxes).toEqual([
            { left: x, top: y, right: x + w, bottom: y + h },
        ]);
        expect(loose).toBe(0);
    });

    it("放在有颜色的底板上，也只框照片", () => {
        const panel = chart((ctx) => {
            ctx.fillStyle = "#dbe7f5";
            ctx.fillRect(60, 60, 280, 180);
            ctx.drawImage(photoOf(120, 80), 111, 97);
        });
        expect(found(panel).boxes).toEqual([
            { left: 111, top: 97, right: 231, bottom: 177 },
        ]);
    });

    it("两张分开的照片各框各的", () => {
        const pair = chart((ctx) => {
            ctx.drawImage(photoOf(100, 80), 40, 90);
            ctx.drawImage(photoOf(100, 80), 240, 90);
        });
        expect(found(pair).boxes).toHaveLength(2);
    });

    it("色块、细线和字都不是照片", () => {
        const words = chart((ctx) => {
            ctx.fillStyle = "#c2410c";
            ctx.fillRect(40, 60, 120, 120);
            ctx.fillStyle = "#334155";
            ctx.font = "16px sans-serif";
            for (let row = 0; row < 8; row++)
                ctx.fillText(
                    "Average accuracy on Video-MME",
                    170,
                    70 + row * 22,
                );
        });
        const { boxes, loose } = found(words);
        expect(boxes).toEqual([]);
        expect(loose).toBeLessThan(0.01);
    });

    it("密密麻麻的散点框不住，记作没框住的", () => {
        const cloud = chart((ctx) => {
            for (let i = 0; i < 2600; i++) {
                const [a, r] = [i * 2.399963, 110 * Math.sqrt((i % 997) / 997)];
                ctx.fillStyle = `hsl(${(i * 47) % 360} 70% 55% / 0.6)`;
                ctx.beginPath();
                ctx.arc(200 + r * Math.cos(a), 150 + r * Math.sin(a), 3, 0, 7);
                ctx.fill();
            }
        });
        const { boxes, loose } = found(cloud);
        expect(boxes).toEqual([]);
        expect(loose).toBeGreaterThan(0.08);
        expect(nightOf(cloud, easel)).toBeNull();
    });
});
