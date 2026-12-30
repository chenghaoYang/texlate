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
});

describe("剪纸封面的错动", () => {
    /** 离原位多远；1 相当于指针在封面边上 */
    const away = () => {
        const [x, y] = sway.mock.lastCall ?? [0, 0];
        return Math.abs(x) + Math.abs(y);
    };
    /** 相邻两次重画之间挪得最多的一次 */
    const leap = () =>
        Math.max(
            ...sway.mock.calls.map(([x, y], i, all) => {
                const [left, top] = all[i - 1] ?? [0, 0];
                return Math.abs(x - left) + Math.abs(y - top);
            }),
        );
    /** 停稳了：画面在原位，图层合上，也没有等着的下一帧 */
    const resting = () => {
        expect(away()).toBe(0);
        expect(close).toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
    };
    let focused: boolean;
    /** 封面的上沿在窗口里多高 */
    let top: number;

    beforeEach(() => {
        focused = true;
        top = 0;
        vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
        vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
            () => new DOMRect(0, top, 300, 400),
        );
    });

    it("没有动作一阵以后慢慢回到原位，不再申请下一帧；有了动作又接着漂", () => {
        mountToBody(() => <PaperArt art={ART} drift />);
        resize(300, 400);
        window.dispatchEvent(new Event("scroll"));
        vi.advanceTimersByTime(15_000);
        expect(away()).toBeGreaterThan(0.2);
        vi.advanceTimersByTime(10_000);
        resting();
        for (const action of ["pointermove", "scroll", "keydown"]) {
            window.dispatchEvent(new Event(action));
            vi.advanceTimersByTime(15_000);
            expect(away(), action).toBeGreaterThan(0.2);
            vi.advanceTimersByTime(10_000);
            resting();
        }
        // 起步、停下和中间都没有跳
        expect(leap()).toBeLessThan(0.04);
    });

    it("一直有动作就一直漂", () => {
        mountToBody(() => <PaperArt art={ART} drift />);
        resize(300, 400);
        for (let i = 0; i < 12; i++) {
            window.dispatchEvent(new Event("pointermove"));
            vi.advanceTimersByTime(5000);
        }
        expect(away()).toBeGreaterThan(0.2);
        expect(vi.getTimerCount()).toBe(1);
    });

    it("窗口失去焦点就停下，回来以后接着漂", () => {
        mountToBody(() => <PaperArt art={ART} drift />);
        resize(300, 400);
        window.dispatchEvent(new Event("focus"));
        vi.advanceTimersByTime(5000);
        focused = false;
        vi.advanceTimersByTime(5000);
        resting();
        // 别的窗口在前面时，指针从上面经过不算
        window.dispatchEvent(new Event("pointermove"));
        vi.advanceTimersByTime(5000);
        resting();
        focused = true;
        window.dispatchEvent(new Event("focus"));
        vi.advanceTimersByTime(5000);
        expect(away()).toBeGreaterThan(0.2);
        expect(leap()).toBeLessThan(0.04);
    });

    it("滚出窗口就停下，滚回来接着漂", () => {
        mountToBody(() => <PaperArt art={ART} drift />);
        resize(300, 400);
        const scroll = (to: number) => {
            top = to;
            window.dispatchEvent(new Event("scroll"));
            vi.advanceTimersByTime(5000);
        };
        scroll(-100);
        expect(away()).toBeGreaterThan(0.2);
        scroll(-500);
        resting();
        scroll(-520);
        resting();
        scroll(-100);
        expect(away()).toBeGreaterThan(0.2);
    });

    it("漂到一半打开“减弱动态效果”，马上回到原位停下", () => {
        mountToBody(() => <PaperArt art={ART} drift />);
        resize(300, 400);
        window.dispatchEvent(new Event("focus"));
        vi.advanceTimersByTime(5000);
        expect(away()).toBeGreaterThan(0.2);
        media.get("(prefers-reduced-motion: reduce)")!.matches = true;
        vi.advanceTimersByTime(1500);
        resting();
        media.get("(prefers-reduced-motion: reduce)")!.matches = false;
    });

    it("指针停在封面上不动时不再申请下一帧，移开后弹回原位", () => {
        const page = mountToBody(() => <PaperArt art={ART} />);
        const host = page.querySelector(".paper-art")!;
        resize(300, 400);
        const point = (type: string, clientX: number) =>
            host.dispatchEvent(
                Object.assign(new Event(type), {
                    pointerType: "mouse",
                    clientX,
                    clientY: 200,
                }),
            );
        point("pointermove", 270);
        vi.advanceTimersByTime(2000);
        expect(sway.mock.lastCall?.[0]).toBeCloseTo(0.8);
        // 只剩过一阵合上图层的那个定时器
        sway.mockClear();
        close.mockClear();
        vi.advanceTimersByTime(60_000);
        expect(sway).not.toHaveBeenCalled();
        expect(close).toHaveBeenCalledTimes(1);
        expect(vi.getTimerCount()).toBe(0);
        point("pointerleave", 310);
        vi.advanceTimersByTime(2000);
        resting();
    });

    it("漂着的时候重画，接着在原来的位置，不闪回去", () => {
        const [art, setArt] = createSignal(ART);
        mountToBody(() => <PaperArt art={art()} drift />);
        resize(300, 400);
        window.dispatchEvent(new Event("focus"));
        vi.advanceTimersByTime(5000);
        const before = sway.mock.lastCall;
        sway.mockClear();
        setArt({ ...ART, hue: 165 });
        expect(paint).toHaveBeenCalledTimes(2);
        expect(sway).toHaveBeenCalledTimes(1);
        const [x, y] = sway.mock.lastCall!;
        expect(x).toBeCloseTo(before![0], 1);
        expect(y).toBeCloseTo(before![1], 1);
    });
});
