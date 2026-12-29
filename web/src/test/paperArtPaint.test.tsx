// @vitest-environment jsdom
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Art } from "../api/client";
import type { Subject } from "../art/easel";
import PaperArt from "../art/PaperArt";
import type { Design } from "../art/scene";
import { mountToBody } from "./helpers";

const { paint, sway, close, media } = vi.hoisted(() => {
    /** 每条媒体查询和听它的人 */
    const media = new Map<string, { matches: boolean; hear(): void }>();
    window.matchMedia = (query) => {
        const one = media.get(query) ?? { matches: false, hear() {} };
        media.set(query, one);
        return {
            get matches() {
                return one.matches;
            },
            addEventListener: (_: string, hear: () => void) =>
                (one.hear = hear),
        } as unknown as MediaQueryList;
    };
    return {
        paint: vi.fn<(subject: Subject) => void>(),
        sway: vi.fn<(x: number, y: number) => void>(),
        close: vi.fn(),
        media,
    };
});
vi.mock("../art/easel", () => ({
    easel: () => ({ paint, sway, close, dispose() {} }),
}));

const ART: Art = { motif: "orbit", hue: 45, seed: 7 };
const cut = (() => ({})) as unknown as Design;
/** 分支里有函数调用时，编译出的 props 每读一次都新建一个计算 */
const half = () => 0.5;
const cutting = () => cut;

/** 观察器报告新的画幅；窗口停下来以后才重画 */
let measured: (width: number, height: number) => void;
const resize = (width: number, height: number) => {
    measured(width, height);
    vi.advanceTimersByTime(500);
};

beforeEach(() => {
    for (const spy of [paint, sway, close]) spy.mockClear();
    vi.useFakeTimers();
    // 没有这个观察器时当作一直在视野里
    vi.stubGlobal("IntersectionObserver", undefined);
    vi.stubGlobal(
        "ResizeObserver",
        class {
            constructor(report: ResizeObserverCallback) {
                measured = (width, height) =>
                    report(
                        [
                            { contentRect: { width, height } },
                        ] as unknown as ResizeObserverEntry[],
                        this as unknown as ResizeObserver,
                    );
            }
            observe() {}
            unobserve() {}
            disconnect() {}
        },
    );
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("剪纸封面作画", () => {
    it("条件写在 props 里，重画多少次都不留下没人释放的计算", () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const [wide, setWide] = createSignal(false);
        mountToBody(() => (
            <PaperArt
                art={ART}
                plate={wide() ? 0.3 : half()}
                design={wide() ? undefined : cutting()}
                drift={wide()}
            />
        ));
        for (const width of [300, 310, 320, 330]) resize(width, 400);
        expect(paint).toHaveBeenCalledTimes(4);
        setWide(true);
        expect(paint).toHaveBeenCalledTimes(5);
        expect(warn).not.toHaveBeenCalled();
    });

    it("占比与剪法一起变时只重画一次，用的是新的那一套", () => {
        const [wide, setWide] = createSignal(false);
        mountToBody(() => (
            <PaperArt
                art={ART}
                plate={wide() ? 0.3 : half()}
                design={wide() ? undefined : cutting()}
            />
        ));
        resize(300, 400);
        expect(paint.mock.lastCall?.[0]).toMatchObject({
            frame: { width: 300, height: 400, plate: 0.5 },
            design: cut,
        });
        setWide(true);
        expect(paint).toHaveBeenCalledTimes(2);
        expect(paint.mock.lastCall?.[0].frame.plate).toBe(0.3);
        expect(paint.mock.lastCall?.[0].design).toBeUndefined();
    });

    it("换了一张名片，要画的内容没变就不重画", () => {
        const [art, setArt] = createSignal<Art>({ ...ART });
        mountToBody(() => <PaperArt art={art()} />);
        resize(300, 400);
        setArt({ ...ART });
        expect(paint).toHaveBeenCalledTimes(1);
        setArt({ ...ART, hue: 165 });
        expect(paint).toHaveBeenCalledTimes(2);
    });

    it("窗口拖到更密的屏幕上，按新的像素密度重画", () => {
        mountToBody(() => <PaperArt art={ART} />);
        resize(300, 400);
        expect(paint.mock.lastCall?.[0].density).toBe(1);
        for (const [ratio, before] of [
            [2, 1],
            [3, 2],
        ]) {
            vi.stubGlobal("devicePixelRatio", ratio);
            media.get(`(resolution: ${before}dppx)`)!.hear();
            // 再密也只画到两倍
            expect(paint.mock.lastCall?.[0].density).toBe(2);
        }
        expect(paint).toHaveBeenCalledTimes(2);
    });

    it("漂到一半打开“减弱动态效果”，回到原位停下", () => {
        mountToBody(() => <PaperArt art={ART} drift />);
        resize(300, 400);
        // 窗口露出来，开始漂
        document.dispatchEvent(new Event("visibilitychange"));
        vi.advanceTimersByTime(2000);
        const [x, y] = sway.mock.lastCall!;
        expect(Math.abs(x) + Math.abs(y)).toBeGreaterThan(0.2);
        media.get("(prefers-reduced-motion: reduce)")!.matches = true;
        vi.advanceTimersByTime(3000);
        expect(sway).toHaveBeenLastCalledWith(0, 0);
        expect(close).toHaveBeenCalled();
        sway.mockClear();
        vi.advanceTimersByTime(3000);
        expect(sway).not.toHaveBeenCalled();
    });
});
