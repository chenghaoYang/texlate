// 在 jsdom 里打开星图的台面。画布给一个什么都答应的 WebGL：位置、镜头、手势与标签照常
// 运行，只是画不出像素。时间由假时钟推进，一帧 16 毫秒。

import { createRoot } from "solid-js";
import { vi } from "vitest";
import type { Atlas } from "../api/client";
import type { Paper } from "../explore/atlas/chart";
import Desk, { type Held } from "../explore/atlas/Desk";
import { createModel } from "../explore/atlas/model";
import * as naming from "../explore/atlas/names";
import type { Names } from "../explore/atlas/names";
import * as staging from "../explore/atlas/stage";
import type { Stage } from "../explore/atlas/stage";
import { survey } from "../explore/atlas/survey";
import { resetRouterForTest } from "../router";
import { bindCommandKeys } from "../ui/commands";
import { MenuHost } from "../ui/menu";
import { mountToBody } from "./helpers";

/** 屏幕的像素密度变了就响；载入时就有人开始听，所以先于别的模块准备好 */
const { density } = vi.hoisted(() => {
    const density = Object.assign(new EventTarget(), { matches: true });
    window.matchMedia = () => density as unknown as MediaQueryList;
    return { density };
});
/** 窗口多大，一个 CSS 像素有几个物理像素 */
const SCREEN = { width: 1440, height: 900, ratio: 1 };
let screen = { ...SCREEN };
let sized = new Set<() => void>();

/** 每个方法都返回它自己；当数字用时是 0 */
const gl: unknown = new Proxy(() => gl, {
    get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : gl),
    set: () => true,
});

/** 开启假时钟，并给出一块 1440 × 900 的屏幕；webgl 为假时浏览器画不出地图 */
export function pretendScreen(webgl = true): void {
    vi.useFakeTimers();
    screen = { ...SCREEN };
    sized = new Set();
    vi.stubGlobal(
        "ResizeObserver",
        class {
            constructor(private tell: () => void) {}
            observe() {
                sized.add(this.tell);
            }
            disconnect() {
                sized.delete(this.tell);
            }
        },
    );
    vi.spyOn(window, "devicePixelRatio", "get").mockImplementation(
        () => screen.ratio,
    );
    // 支持的最低系统上还没有它
    vi.spyOn(AbortSignal, "any").mockImplementation(() => {
        throw new TypeError("AbortSignal.any is not a function");
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((
        kind: string,
    ) => (webgl && kind === "webgl2" ? gl : null)) as never);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
        () => screen.width,
    );
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(
        () => screen.height,
    );
    Element.prototype.scrollIntoView = () => {};
    // 直接到终点；途中的样子另有用例
    vi.stubGlobal("matchMedia", (query: string) =>
        query.includes("resolution")
            ? density
            : Object.assign(new EventTarget(), {
                  matches: query.includes("reduce"),
              }),
    );
    density.dispatchEvent(new Event("change"));
}

/** 改窗口大小，或把窗口拖到另一块屏幕上 */
export async function reshape(next: Partial<typeof SCREEN>): Promise<void> {
    const { ratio } = screen;
    screen = { ...screen, ...next };
    if (screen.ratio !== ratio) density.dispatchEvent(new Event("change"));
    // 网页尺寸没变时，尺寸观察器不会响
    if (next.width || next.height) for (const tell of sized) tell();
    await pass();
}

/** 过多少毫秒 */
export const pass = (ms = 400) => vi.advanceTimersByTimeAsync(ms);

interface Arrival {
    /** 网址里指明的论文、岛或空白 */
    focus?: string;
    /** 图刚重画过：换掉的那张看到哪里 */
    held?: Held;
    /** 接着上一次离开时看；缺省从全图开始，不受前一个用例影响 */
    resume?: boolean;
}

export async function openDesk(
    atlas: Atlas,
    { focus, held, resume = !!held }: Arrival = {},
) {
    window.location.hash = focus
        ? `#/atlas?focus=${encodeURIComponent(focus)}`
        : "#/atlas";
    resetRouterForTest();
    const stages = vi.spyOn(staging, "createStage");
    const names = vi.spyOn(naming, "createNames");
    const { chart, home, coast } = survey(atlas, true);
    if (!resume)
        createRoot((dispose) => {
            const { setLens, showAll } = createModel(() => chart);
            setLens("meaning");
            showAll();
            dispose();
        });
    let left: Held | undefined;
    const el = mountToBody(() => {
        bindCommandKeys();
        return (
            <>
                <Desk
                    chart={chart}
                    home={home}
                    coast={coast}
                    working=""
                    jobs={() => []}
                    held={held}
                    hold={(now) => (left = now)}
                />
                <MenuHost />
            </>
        );
    });
    // 前一个用例离开时可能停在列表上，或开着小图
    if (!resume)
        for (const css of [".atlas-quarters-close", "[aria-label=地图]"])
            el.querySelector<HTMLElement>(css)?.click();
    const map = el.querySelector<HTMLElement>(".atlas-map")!;
    const stage = () => stages.mock.results.at(-1)!.value as Stage;
    if (!resume && !focus) {
        const { camera } = stage();
        camera.fly(camera.framing(home.box), true);
    }
    await pass();
    /** 这篇此刻在屏幕上的位置 */
    const at = (paper: Paper): [number, number] => {
        const { x, y } = stage().spot(paper);
        return [x, y];
    };
    const click = async (
        [clientX, clientY]: readonly [number, number],
        init: MouseEventInit = {},
    ) => {
        map.dispatchEvent(
            new MouseEvent("click", {
                clientX,
                clientY,
                bubbles: true,
                detail: 1,
                ...init,
            }),
        );
        await pass();
    };
    return {
        chart,
        map,
        /** 离开页面时交出来的样子 */
        held: () => left,
        at,
        click,
        /** 它的点露在外面，没有被别的字盖住 */
        bare: (paper: Paper): boolean => {
            const { at: textAt } = names.mock.results.at(-1)!.value as Names;
            const hit = textAt(...at(paper));
            return !hit || ("paper" in hit && hit.paper === paper);
        },
        /** 放大到几倍；1 是全图 */
        zoom: () => stage().camera.view.k,
        /** 屏幕上这一处是哪座岛，水面是 -1 */
        isleAt: (x: number, y: number) => stage().isleAt(x, y),
    };
}

export type DeskKit = Awaited<ReturnType<typeof openDesk>>;

/** 地图上写着的字，不算正在退场的 */
export const written = (): string[] =>
    [
        ...document.querySelectorAll<HTMLElement>(
            ".atlas-tag:not([data-gone]) > span:last-child",
        ),
    ].map((tag) =>
        [...tag.querySelectorAll("b")].map((line) => line.textContent).join(""),
    );

export async function press(key: string, init: KeyboardEventInit = {}) {
    (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent("keydown", {
            key,
            bubbles: true,
            cancelable: true,
            ...init,
        }),
    );
    await pass();
}
