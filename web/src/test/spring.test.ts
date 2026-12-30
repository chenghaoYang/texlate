import { afterEach, describe, expect, it, vi } from "vitest";
import { onto, spring, springAt, unfolding } from "../motion/spring";
import { place } from "../ui/Popover";

describe("弹簧缓动", () => {
    it("无回弹时单调到达终点且不越界", () => {
        let last = 0;
        for (let t = 0; t <= 2; t += 0.02) {
            const x = springAt(t, 0.5, 0);
            expect(x).toBeGreaterThanOrEqual(last - 1e-9);
            expect(x).toBeLessThanOrEqual(1);
            last = x;
        }
        expect(last).toBeCloseTo(1, 3);
    });

    it("有回弹时会短暂越过终点再收回", () => {
        const path = Array.from({ length: 100 }, (_, i) =>
            springAt(i / 100, 0.5, 0.3),
        );
        expect(Math.max(...path)).toBeGreaterThan(1.02);
        expect(path[99]).toBeCloseTo(1, 2);
    });

    it("输出可直接用于 CSS，且以终点收尾", () => {
        const { duration, easing } = spring(0.35, 0.15);
        expect(duration).toBeGreaterThan(300);
        expect(duration).toBeLessThan(900);
        expect(easing).toMatch(/^linear\(0\.0000, .*, 1\)$/);
    });
});

describe("面板从来处展开", () => {
    const at = (box: DOMRectLike, borderTopLeftRadius = "0px") =>
        ({
            getBoundingClientRect: () => box,
            style: { borderTopLeftRadius },
        }) as unknown as HTMLElement;
    /** 裁剪框的四边与圆角 */
    const cut = ({ clipPath }: Keyframe) =>
        [...String(clipPath).matchAll(/-?[\d.]+/g)].map(Number);
    afterEach(() => vi.unstubAllGlobals());

    it("对得上的那一块正好叠在来处，面板等比缩放", () => {
        const panel = new DOMRectLike(200, 80, 1040, 740);
        const page = new DOMRectLike(228, 108, 528, 684);
        const cover = new DOMRectLike(969, 64, 202, 261.7);
        const [x, y, scale, ...rest] = [
            ...onto(at(panel), cover, at(page))!.matchAll(/-?[\d.]+/g),
        ].map(Number);
        expect(rest).toEqual([]);
        // 缩放以面板的中心为准
        const moved = (point: number, centre: number, by: number) =>
            centre + (point - centre) * scale + by;
        expect(moved(page.left, 720, x)).toBeCloseTo(cover.left, 0);
        expect(moved(page.top, 450, y)).toBeCloseTo(cover.top, 0);
        expect(page.width * scale).toBeCloseTo(cover.width, 0);
    });

    it("起先只露出封面，再展开成一整张，圆角都在", () => {
        vi.stubGlobal("getComputedStyle", (el: HTMLElement) => el.style);
        const panel = at(new DOMRectLike(200, 80, 1040, 740), "18px");
        const page = at(new DOMRectLike(228, 108, 528, 684), "6px");
        const cover = new DOMRectLike(969, 64, 264, 342);
        const [piece, whole, beyond] = unfolding(panel, page, cover);
        expect(cut(piece)).toEqual([28, 484, 28, 28, 6]);
        expect(cut(whole)).toEqual([0, 18]);
        // 停下之前把投影放出来
        expect(cut(beyond)[0]).toBeLessThan(0);
    });

    it("封面比来处宽时两边多出来的也裁掉，正好落在来处上", () => {
        vi.stubGlobal("getComputedStyle", (el: HTMLElement) => el.style);
        const panel = at(new DOMRectLike(60, 60, 600, 720));
        const banner = at(new DOMRectLike(60, 60, 600, 300));
        const cover = new DOMRectLike(240, 100, 75, 100);
        const [top, right, bottom, left] = cut(
            unfolding(panel, banner, cover)[0],
        );
        // 露出来的那块缩到三分之一，恰是来处的大小
        expect((600 - left - right) / 3).toBeCloseTo(cover.width, 5);
        expect((720 - top - bottom) / 3).toBeCloseTo(cover.height, 5);
        expect(left).toBe(right);
        expect(top).toBe(0);
    });

    it("来处已经不在页面上时不飞", () => {
        const box = new DOMRectLike(0, 0, 100, 100);
        expect(onto(at(box), new DOMRectLike(0, 0, 0, 0))).toBeUndefined();
    });
});

describe("浮层定位", () => {
    const view = { width: 1000, height: 700 };
    const size = { width: 300, height: 200 };

    it("下方放不下时翻到上方", () => {
        const at = place(new DOMRectLike(400, 600, 40, 30), size, view);
        expect(at.side).toBe("top");
        expect(at.top).toBe(600 - 8 - 200);
    });

    it("上下都放不下时去宽敞的一侧，只占那一侧的高度，不盖住按钮", () => {
        const tall = { width: 300, height: 700 };
        const at = place(new DOMRectLike(400, 500, 40, 30), tall, view);
        expect(at.side).toBe("top");
        expect(at.room).toBe(500 - 8 - 12);
        expect(at.top).toBe(12);
        expect(at.top + at.room).toBeLessThanOrEqual(500);
        const low = place(new DOMRectLike(400, 200, 40, 30), tall, view, "top");
        expect(low.side).toBe("bottom");
        expect(low.top).toBe(230 + 8);
        expect(low.top + low.room).toBeLessThanOrEqual(view.height);
    });

    it("靠近窗口边缘时整体留在可见范围内", () => {
        const at = place(new DOMRectLike(980, 100, 20, 20), size, view);
        expect(at.left + size.width).toBeLessThanOrEqual(view.width - 12);
    });
});

/** node 环境没有 DOMRect */
class DOMRectLike {
    constructor(
        readonly left: number,
        readonly top: number,
        readonly width: number,
        readonly height: number,
    ) {}
    readonly x = 0;
    readonly y = 0;
    get right() {
        return this.left + this.width;
    }
    get bottom() {
        return this.top + this.height;
    }
    toJSON() {
        return this;
    }
}
