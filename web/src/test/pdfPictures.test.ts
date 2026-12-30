import { describe, expect, it } from "vitest";
import { easel, release, watch, type Cover } from "../reader/pdf/pictures";
import { looksDrawn } from "../theme/drawings";
import { photoOf, pictureOf, useRealCanvases } from "./_canvaskit";

useRealCanvases();

const photo = () => photoOf(40, 40);

/** 某一点被照片盖住了多少，0–255 */
function coverAt(cover: Cover, x: number, y: number): number {
    const row = cover.rows(y, 1);
    return row ? row.data[x * 4 + 3]! : 0;
}

function pageOf(size = 100) {
    const ctx = easel(size, size, false);
    return { ctx, cover: watch(ctx) };
}

describe("记下照片画在哪里", () => {
    it("只有画过照片的地方算照片", () => {
        const { ctx, cover } = pageOf();
        expect(cover.rows(0, 100)).toBeNull();
        ctx.fillRect(0, 0, 100, 100);
        ctx.translate(10, 20);
        ctx.drawImage(photo(), 0, 0, 30, 30);
        expect(coverAt(cover, 25, 35)).toBe(255);
        expect(coverAt(cover, 5, 5)).toBe(0);
        expect(coverAt(cover, 45, 35)).toBe(0);
    });

    it("裁成圆的照片，圆外面不算；还原以后不再裁", () => {
        const { ctx, cover } = pageOf();
        const circle = new Path2D();
        circle.arc(50, 50, 20, 0, Math.PI * 2);
        ctx.save();
        ctx.clip(circle);
        ctx.drawImage(photo(), 0, 0, 100, 100);
        expect(coverAt(cover, 50, 50)).toBe(255);
        expect(coverAt(cover, 5, 5)).toBe(0);
        ctx.restore();
        ctx.drawImage(photo(), 0, 0, 10, 10);
        expect(coverAt(cover, 5, 5)).toBe(255);
    });

    it("半透明的照片按透明度算", () => {
        const { ctx, cover } = pageOf();
        ctx.globalAlpha = 0.5;
        ctx.drawImage(photo(), 0, 0, 100, 100);
        expect(coverAt(cover, 50, 50)).toBeGreaterThan(110);
        expect(coverAt(cover, 50, 50)).toBeLessThan(145);
    });

    it("先在别处画好再贴过来的一组，只有其中的照片算照片", () => {
        const { ctx, cover } = pageOf();
        const group = easel(50, 50);
        watch(group);
        group.fillRect(0, 0, 50, 10);
        group.drawImage(photo(), 0, 20, 30, 30);
        ctx.drawImage(group.canvas, 40, 40);
        expect(coverAt(cover, 50, 70)).toBe(255);
        expect(coverAt(cover, 50, 45)).toBe(0);
        expect(coverAt(cover, 85, 70)).toBe(0);
    });

    it("被蒙版遮掉的部分不算", () => {
        const { ctx, cover } = pageOf();
        const mask = pictureOf(100, 100, (m) => m.fillRect(0, 0, 50, 100));
        ctx.drawImage(photo(), 0, 0, 100, 100);
        ctx.globalCompositeOperation = "destination-in";
        ctx.drawImage(mask, 0, 0);
        expect(coverAt(cover, 20, 50)).toBe(255);
        expect(coverAt(cover, 80, 50)).toBe(0);
    });

    it("用位图做的字只借形状，填上颜色以后不算照片", () => {
        const { ctx, cover } = pageOf();
        const stencil = easel(40, 40);
        watch(stencil);
        stencil.drawImage(photo(), 0, 0);
        stencil.globalCompositeOperation = "source-in";
        stencil.fillStyle = "#c00";
        stencil.fillRect(0, 0, 40, 40);
        ctx.drawImage(stencil.canvas, 0, 0);
        expect(cover.rows(0, 100)).toBeNull();
    });

    it("擦掉的地方不再算", () => {
        const { ctx, cover } = pageOf();
        ctx.drawImage(photo(), 0, 0, 100, 100);
        ctx.clearRect(0, 0, 50, 100);
        expect(coverAt(cover, 20, 50)).toBe(0);
        expect(coverAt(cover, 80, 50)).toBe(255);
    });

    it("一块画布改了大小再用，不带着上回的裁剪", () => {
        const { ctx, cover } = pageOf();
        const corner = new Path2D();
        corner.rect(0, 0, 10, 10);
        ctx.clip(corner);
        release(ctx.canvas);
        ctx.canvas.width = ctx.canvas.height = 60;
        ctx.drawImage(photo(), 0, 0, 60, 60);
        expect(coverAt(cover, 40, 40)).toBe(255);
    });

    it("存成位图的折线图跟正文一起换色", () => {
        const { ctx, cover } = pageOf();
        const chart = pictureOf(120, 80, (c) => {
            c.fillStyle = "#fff";
            c.fillRect(0, 0, 120, 80);
            c.strokeStyle = "#36c";
            c.lineWidth = 2;
            c.beginPath();
            c.moveTo(5, 70);
            c.lineTo(60, 30);
            c.lineTo(115, 10);
            c.stroke();
        });
        ctx.drawImage(chart, 0, 0, 100, 60);
        expect(cover.rows(0, 100)).toBeNull();
    });
});

describe("分清照片和画出来的图", () => {
    const judge = (paint: (ctx: CanvasRenderingContext2D) => void) =>
        looksDrawn(
            pictureOf(128, 128, paint)
                .getContext("2d")!
                .getImageData(0, 0, 128, 128),
        );
    const white = (ctx: CanvasRenderingContext2D) => {
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, 128, 128);
    };
    const labels = (ctx: CanvasRenderingContext2D) => {
        ctx.fillStyle = "#111";
        for (let y = 6; y < 128; y += 16) ctx.fillRect(8, y, 60, 3);
    };

    it.each<[string, boolean, (ctx: CanvasRenderingContext2D) => void]>([
        [
            "白底上的色块和字",
            true,
            (ctx) => {
                white(ctx);
                ctx.fillStyle = "#e8b04a";
                ctx.fillRect(20, 40, 50, 30);
                labels(ctx);
            },
        ],
        ["透明底上的黑字", true, labels],
        [
            "透明底上的白框和彩色线，字很少",
            true,
            (ctx) => {
                ctx.fillStyle = "#fff";
                ctx.fillRect(10, 10, 60, 50);
                ctx.fillStyle = "#2a7de1";
                ctx.fillRect(10, 80, 100, 4);
                ctx.fillStyle = "#111";
                ctx.fillRect(16, 20, 40, 2);
            },
        ],
        ["一张照片", false, (ctx) => ctx.drawImage(photoOf(128, 128), 0, 0)],
        [
            "白底上摆着几张照片",
            false,
            (ctx) => {
                white(ctx);
                for (const [x, y] of [
                    [8, 8],
                    [72, 8],
                    [8, 72],
                ] as const)
                    ctx.drawImage(photoOf(48, 48), x, y);
            },
        ],
        [
            "透明底上的彩色标志",
            false,
            (ctx) => {
                ["#4285f4", "#ea4335", "#fbbc05", "#34a853"].forEach(
                    (color, i) => {
                        ctx.fillStyle = color;
                        ctx.fillRect(10 + i * 28, 40, 24, 48);
                    },
                );
            },
        ],
    ])("%s → 跟正文一起换：%s", (_, drawn, paint) => {
        expect(judge(paint)).toBe(drawn);
    });
});
