// @vitest-environment jsdom
// 论文原图：几幅子图怎样分行。
import { describe, expect, it } from "vitest";
import { panels } from "../blocks/Figure";

const image = (width: number, height: number) => ({ width, height });
const three = [image(720, 520), image(720, 520), image(720, 520)];

describe("子图分行", () => {
    it("放得下时排成一行，正好占满宽度", () => {
        const { perRow, height } = panels(three, 680);
        expect(perRow).toBe(3);
        const used = 3 * height * (720 / 520) + 3 * 20 + 2 * 12;
        expect(used).toBeLessThanOrEqual(680);
        expect(used).toBeGreaterThan(670);
    });

    it("一行放不下时折行，每幅仍然等高", () => {
        const { perRow, height } = panels(three, 340);
        expect(perRow).toBe(2);
        expect(height).toBeGreaterThanOrEqual(96);
    });

    it("一幅都嫌窄时各占一行", () => {
        expect(panels(three, 200).perRow).toBe(1);
    });

    it("不放得比原图还大", () => {
        expect(panels([image(300, 180)], 1000).height).toBe(180);
    });

    it("尺寸缺失时照样给出能用的高度", () => {
        const { perRow, height } = panels([image(0, 0), image(0, 0)], 680);
        expect(perRow).toBe(2);
        expect(height).toBeGreaterThan(100);
    });
});
