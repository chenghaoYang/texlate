// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { edgeScroll } from "../ui/edgeScroll";

describe("拖到边缘时自动滚动", () => {
    let list: HTMLElement;
    let detach: () => void;
    let now = 0;
    let frames: FrameRequestCallback[] = [];

    beforeEach(() => {
        now = 1000;
        frames = [];
        vi.spyOn(performance, "now").mockImplementation(() => now);
        vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) =>
            frames.push(run),
        );
        vi.stubGlobal("cancelAnimationFrame", () => void (frames = []));
        list = document.createElement("div");
        list.getBoundingClientRect = () => new DOMRect(0, 100, 240, 600);
        document.body.append(list);
        detach = edgeScroll(list);
    });
    afterEach(() => {
        detach();
        list.remove();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    const drag = (clientY: number) => {
        const event = new MouseEvent("dragover", { clientY, bubbles: true });
        list.dispatchEvent(event);
    };
    /** 走过几帧，每帧 16 毫秒 */
    const run = (count: number) => {
        for (let i = 0; i < count; i++) {
            now += 16;
            const [next] = frames.splice(0);
            next?.(now);
        }
    };

    it("贴着下边缘每秒滚 1200 像素，离边缘越远越慢", () => {
        drag(700);
        run(25);
        expect(list.scrollTop).toBeCloseTo(480, -1);
        list.scrollTop = 0;
        drag(660);
        run(25);
        expect(list.scrollTop).toBeCloseTo(240, -1);
    });

    it("在中间不滚，靠近上边缘往回滚", () => {
        list.scrollTop = 500;
        drag(400);
        run(10);
        expect(list.scrollTop).toBe(500);
        drag(100);
        run(10);
        expect(list.scrollTop).toBeLessThan(500);
    });

    it("放下之后立刻停，拖出去半秒多也停", () => {
        drag(700);
        run(3);
        window.dispatchEvent(new Event("drop"));
        const at = list.scrollTop;
        run(5);
        expect(list.scrollTop).toBe(at);

        drag(700);
        run(30);
        const far = list.scrollTop;
        run(60);
        expect(frames).toHaveLength(0);
        expect(list.scrollTop - far).toBeLessThan(300);
    });
});
