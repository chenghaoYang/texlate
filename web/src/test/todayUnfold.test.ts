import { afterEach, describe, expect, it, vi } from "vitest";
import {
    clipTo,
    createUnfold,
    fillFrame,
    giveWay,
    mixBox,
    settle,
    type Box,
} from "../explore/today/unfold";

const card: Box = { left: 40, top: 100, width: 900, height: 500 };
const plate: Box = { left: 40, top: 60, width: 400, height: 800 };

describe("卡片展开成故事页", () => {
    it("两头分别正好是卡片和封面", () => {
        expect(mixBox(card, plate, 0)).toEqual(card);
        expect(mixBox(card, plate, 1)).toEqual(plate);
        expect(fillFrame(plate, plate, 17)).toEqual({
            transform: "translate(0.00px, 0.00px) scale(1.0000)",
            clipPath: "inset(0.00px 0.00px 0.00px 0.00px round 17.00px)",
        });
    });

    it("封面放大到盖满卡片，多出来的上下裁掉", () => {
        const { transform, clipPath } = fillFrame(plate, card, 18);
        expect(transform).toBe("translate(250.00px, -110.00px) scale(2.2500)");
        // 裁剪量按放大前的尺寸写：800 高只露出 500 ÷ 2.25
        expect(clipPath).toBe(
            "inset(288.89px 0.00px 288.89px 0.00px round 8.00px)",
        );
    });

    it("卡面贴着左边，只从右边裁，左边的字一个不缺", () => {
        // 走到一半，框比卡片窄、比卡片高
        const frame = mixBox(card, plate, 0.5);
        const { transform, clipPath } = fillFrame(card, frame, 13, 0);
        const scale = frame.height / card.height;
        expect(transform).toContain(`scale(${scale.toFixed(4)})`);
        const [top, right, bottom, left] = /inset\((.+) round/
            .exec(clipPath)![1]
            .split(" ")
            .map(parseFloat);
        expect([top, bottom, left]).toEqual([0, 0, 0]);
        expect(right).toBeCloseTo(card.width - frame.width / scale, 1);
        // 缩放以中心为准：换算回来，左缘正好落在框的左缘
        const x = parseFloat(/translate\(([-\d.]+)px/.exec(transform)![1]);
        const middle = card.left + card.width / 2 + x;
        expect(middle - (card.width * scale) / 2).toBeCloseTo(frame.left, 1);
    });

    it("正文一直挨着画的边，画收到位它也到位", () => {
        const edge = (p: number) => {
            const frame = mixBox(card, plate, p);
            return frame.left + frame.width;
        };
        for (const p of [0, 0.3, 0.7])
            expect(giveWay(plate, mixBox(card, plate, p), true)).toBe(
                `translateX(${(edge(p) - edge(1)).toFixed(2)}px)`,
            );
        expect(giveWay(plate, plate, true)).toBe("translateX(0.00px)");
    });

    it("正文在画下面时往下让；画还没遮到它就不动", () => {
        const lead: Box = { left: 40, top: 60, width: 900, height: 300 };
        expect(giveWay(lead, card, false)).toBe("translateY(240.00px)");
        expect(giveWay(lead, { ...card, top: -600 }, false)).toBe(
            "translateY(0.00px)",
        );
    });

    it("整页裁到只露出卡片那一块", () => {
        const view = { left: 0, top: 0, width: 1200, height: 900 };
        expect(clipTo(card, view, 17)).toBe(
            "inset(100.00px 260.00px 300.00px 40.00px round 17.00px)",
        );
        expect(clipTo(view, view, 0)).toBe(
            "inset(0.00px 0.00px 0.00px 0.00px round 0.00px)",
        );
    });

    it("弹簧走到目标，不越过去", () => {
        let gap = -1;
        let speed = 0;
        for (let i = 0; i < 90; i++) {
            [gap, speed] = settle(gap, speed, 12, 1 / 60);
            expect(gap).toBeLessThanOrEqual(0);
        }
        expect(Math.abs(gap)).toBeLessThan(0.002);
    });

    it("中途掉头时速度接得上，先减速再往回走", () => {
        let gap = -1;
        let speed = 0;
        for (let i = 0; i < 8; i++)
            [gap, speed] = settle(gap, speed, 12, 1 / 60);
        const at = 1 + gap;
        // 目标从 1 换成 0，离目标的距离变成 at，速度不变
        const [next] = settle(at, speed, 14, 1 / 60);
        expect(next).toBeGreaterThan(at);
        let back = at;
        for (let i = 0; i < 90; i++)
            [back, speed] = settle(back, speed, 14, 1 / 60);
        expect(Math.abs(back)).toBeLessThan(0.002);
    });
});

describe("数字封面上的字", () => {
    afterEach(() => void vi.unstubAllGlobals());

    it("跟着展开走，到头以后撤掉", async () => {
        const written = new Map<string, string>();
        const part = (style: object = {}) =>
            ({
                style: { setProperty() {}, removeProperty() {}, ...style },
                getBoundingClientRect: () => ({ ...card, bottom: 600 }),
            }) as unknown as HTMLElement;
        const cover = part({
            setProperty: (name: string, value: string) =>
                written.set(name, value),
            removeProperty: (name: string) => written.delete(name),
        });
        let now = performance.now();
        const seen: number[] = [];
        vi.stubGlobal("cancelAnimationFrame", () => {});
        vi.stubGlobal("requestAnimationFrame", (next: FrameRequestCallback) => {
            seen.push(Number(written.get("--open")));
            setTimeout(() => next((now += 16)));
            return 1;
        });
        await createUnfold({
            layer: part(),
            cover,
            words: part(),
            bar: part(),
            dim: part(),
        }).go(1, undefined);
        expect(seen[0]).toBe(0);
        expect(seen.at(-1)).toBeGreaterThan(0.9);
        expect(written.has("--open")).toBe(false);
    });
});
