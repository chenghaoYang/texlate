import { describe, expect, it } from "vitest";
import {
    clipTo,
    fillFrame,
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
            clipPath: "inset(0.00px 0.00px round 17.00px)",
        });
    });

    it("封面放大到盖满卡片，多出来的上下裁掉", () => {
        const { transform, clipPath } = fillFrame(plate, card, 18);
        expect(transform).toBe("translate(250.00px, -110.00px) scale(2.2500)");
        // 裁剪量按放大前的尺寸写：800 高只露出 500 ÷ 2.25
        expect(clipPath).toBe("inset(288.89px 0.00px round 8.00px)");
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
