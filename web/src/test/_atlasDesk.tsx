// 在 jsdom 里打开星图的台面。画布给一个什么都答应的 WebGL：位置、镜头、手势与标签照常
// 运行，只是画不出像素。时间由假时钟推进，一帧 16 毫秒。

import { vi } from "vitest";
import type { Atlas } from "../api/client";
import type { Paper } from "../explore/atlas/chart";
import Desk, { type Held } from "../explore/atlas/Desk";
import * as stages from "../explore/atlas/stage";
import type { Stage } from "../explore/atlas/stage";
import { survey } from "../explore/atlas/survey";
import { resetRouterForTest } from "../router";
import { mountToBody } from "./helpers";

const WIDTH = 1440;
const HEIGHT = 900;

/** 每个方法都返回它自己；当数字用时是 0 */
const gl: unknown = new Proxy(() => gl, {
    get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : gl),
    set: () => true,
});

/** 开启假时钟，并给出一块 1440 × 900 的屏幕；webgl 为假时浏览器画不出地图 */
export function pretendScreen(webgl = true): void {
    vi.useFakeTimers();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((
        kind: string,
    ) => (webgl && kind === "webgl2" ? gl : null)) as never);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(
        WIDTH,
    );
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(
        HEIGHT,
    );
    Element.prototype.scrollIntoView = () => {};
    // 直接到终点；途中的样子另有用例
    vi.stubGlobal("matchMedia", (query: string) => ({
        matches: query.includes("reduce"),
        addEventListener: () => {},
        removeEventListener: () => {},
    }));
}

/** 过多少毫秒 */
export const pass = (ms = 400) => vi.advanceTimersByTimeAsync(ms);

export async function openDesk(
    atlas: Atlas,
    { focus, held }: { focus?: string; held?: Held } = {},
) {
    window.location.hash = focus
        ? `#/atlas?focus=${encodeURIComponent(focus)}`
        : "#/atlas";
    resetRouterForTest();
    const create = vi.spyOn(stages, "createStage");
    const { chart, home, coast } = survey(atlas, true);
    let left: Held | undefined;
    const el = mountToBody(() => (
        <Desk
            chart={chart}
            home={home}
            coast={coast}
            working=""
            jobs={() => []}
            held={held}
            hold={(now) => (left = now)}
        />
    ));
    await pass();
    const map = el.querySelector<HTMLElement>(".atlas-map")!;
    const stage = () => create.mock.results.at(-1)!.value as Stage;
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
