// @vitest-environment jsdom
// 论文图跟着所在的那一面换样子：什么时候换、换的时候露不露面、换回来。
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { uiTheme } from "../theme/preferences";
import { takeAfter, watchFigures } from "../ui/figures";
import type { FigureDone, FigureJob } from "../ui/figures.worker";
import { flush } from "./_taskkit";
import { mountToBody } from "./helpers";

/** 后台换色的替身：记下交来的活，由用例来答复 */
class Painter {
    static readonly jobs: FigureJob[] = [];
    static all: Painter[] = [];
    onmessage: ((event: { data: FigureDone }) => void) | null = null;
    onerror: (() => void) | null = null;
    constructor() {
        Painter.all.push(this);
    }
    postMessage(job: FigureJob) {
        Painter.jobs.push(job);
    }
}
const answer = async (night: Blob | null) => {
    const { id } = Painter.jobs.shift()!;
    Painter.all.at(-1)!.onmessage!({ data: { id, night } });
    await flush();
};

/** 图边上一圈是不是白的，由用例说 */
let white = true;
const picture = () => document.querySelector("img")!;
const look = () => picture().dataset.look;
/** 浏览器取到了图；事件不冒泡 */
const arrive = async () => {
    picture().dispatchEvent(new Event("load"));
    await flush();
};
const wear = async (theme: "light" | "dark") => {
    document.documentElement.dataset.theme = theme;
    uiTheme.set(theme);
    await flush();
};

/** 换过色的会留着，所以每个用例用自己的图 */
let made = 0;
let src = "";
function show(ui = () => <img class="paper-figure" src={src} />) {
    mountToBody(() => {
        watchFigures();
        return ui();
    });
}

beforeEach(() => {
    Painter.jobs.length = 0;
    white = true;
    src = `/figure-${++made}.png`;
    vi.stubGlobal("Worker", Painter);
    vi.stubGlobal("createImageBitmap", async () => ({ close: vi.fn() }));
    URL.createObjectURL = () => `blob:night-${++made}`;
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(
        true,
    );
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(
        800,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
        fillRect: vi.fn(),
        drawImage: vi.fn(),
        getImageData: () => ({
            data: new Uint8ClampedArray(96 * 96 * 4).fill(white ? 255 : 90),
        }),
    } as never);
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete document.documentElement.dataset.theme;
    uiTheme.set("light");
});

describe("论文图换样子", () => {
    it("浅色里：白底的融进纸面，照片照原样，都不必换色", async () => {
        await wear("light");
        show();
        await arrive();
        expect(look()).toBe("white");
        white = false;
        await arrive();
        expect(look()).toBe("photo");
        expect(Painter.jobs).toEqual([]);
    });

    it("深色里：换好以前不露面，换好了才换上", async () => {
        await wear("dark");
        show();
        await arrive();
        expect(look()).toBeUndefined();
        await answer(new Blob());
        expect(picture().src).toBe(`blob:night-${made}`);
        expect(look()).toBeUndefined();
        await arrive();
        expect(look()).toBe("night");
    });

    it("深色里的照片只压暗", async () => {
        await wear("dark");
        show();
        await arrive();
        await answer(null);
        expect(look()).toBe("dimmed");
        expect(picture().getAttribute("src")).toBe(src);
    });

    it("换不成时按照片办，不会一直空着", async () => {
        await wear("dark");
        show();
        await arrive();
        Painter.all.at(-1)!.onerror!();
        await flush();
        expect(look()).toBe("dimmed");
    });

    it("换成深色时图跟着换，换回浅色又是原图；再换一次不必重算", async () => {
        await wear("light");
        show();
        await arrive();
        await wear("dark");
        expect(look()).toBeUndefined();
        await answer(new Blob());
        await arrive();
        expect(look()).toBe("night");

        await wear("light");
        expect(picture().src).toBe(new URL(src, location.href).href);
        await arrive();
        expect(look()).toBe("white");

        await wear("dark");
        expect(picture().src).toBe(`blob:night-${made}`);
        expect(Painter.jobs).toEqual([]);
    });

    it("压在浅色纸上的，界面是深色也照原样", async () => {
        await wear("dark");
        show(() => (
            <div data-theme="light">
                <img class="paper-figure" src={src} />
            </div>
        ));
        await arrive();
        expect(look()).toBe("white");
        expect(Painter.jobs).toEqual([]);
    });

    it("等的时候换成了另一张图，先前那张的结果不用", async () => {
        const [shown, setShown] = createSignal(src);
        await wear("dark");
        show(() => <img class="paper-figure" src={shown()} />);
        await arrive();
        setShown("/another.png");
        await arrive();
        await answer(new Blob());
        expect(picture().getAttribute("src")).toBe("/another.png");
        await answer(new Blob());
        expect(picture().src).toBe(`blob:night-${made}`);
    });

    describe("放大看页面上的图", () => {
        /** 页面上那张已经换好色，再放一张要放大的 */
        const enlarge = async (place = <span />) => {
            await wear("dark");
            show(() => (
                <>
                    <img class="paper-figure" src={src} />
                    {place}
                </>
            ));
            await arrive();
            await answer(new Blob());
            await arrive();
            const large = document.createElement("img");
            large.className = "paper-figure";
            large.src = src;
            document.querySelector("span")!.append(large);
            takeAfter(large, picture());
            return large;
        };

        it("直接是换好的样子，不用再等一遍", async () => {
            const large = await enlarge();
            expect(large.src).toBe(picture().src);
            expect(large.dataset.look).toBe("night");
            large.dispatchEvent(new Event("load"));
            await flush();
            expect(large.dataset.look).toBe("night");
            expect(Painter.jobs).toEqual([]);
        });

        it("两处一深一浅时，各按各的来", async () => {
            const large = await enlarge(<span data-theme="light" />);
            expect(large.getAttribute("src")).toBe(src);
            large.dispatchEvent(new Event("load"));
            await flush();
            expect(large.dataset.look).toBe("white");
        });
    });

    it("别的图不归它管", async () => {
        await wear("dark");
        show(() => <img src="/cover.png" />);
        await arrive();
        expect(look()).toBeUndefined();
        expect(Painter.jobs).toEqual([]);
    });
});
