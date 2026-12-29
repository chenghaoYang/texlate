// @vitest-environment jsdom
// 地图上的手势、键盘与焦点：真实的台面，只是画不出像素。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { atlasOf } from "./_atlas";
import { openDesk, pretendScreen, press, type DeskKit } from "./_atlasDesk";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

beforeEach(() => pretendScreen());
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

const panel = () =>
    document
        .querySelector(".atlas-panel h2")
        ?.textContent.replaceAll("\u200b", "");

/** 一处水面：不在任何岛上，附近也没有论文 */
const water = ({ isleAt }: DeskKit): [number, number] => {
    for (let x = 60; x < 1400; x += 20)
        for (let y = 100; y < 700; y += 20) {
            const wet = [-30, 0, 30].every((dx) =>
                [-30, 0, 30].every((dy) => isleAt(x + dx, y + dy) < 0),
            );
            if (wet) return [x, y];
        }
    throw new Error("没有水面");
};

describe("焦点框", () => {
    const framed = ({ map }: DeskKit) => map.dataset.entered !== undefined;
    /** 焦点是不是用键盘移进来的，由浏览器说 */
    const enter = ({ map }: DeskKit, byKeyboard: boolean) => {
        const matches = map.matches.bind(map);
        vi.spyOn(map, "matches").mockImplementation((selector) =>
            selector === ":focus-visible" ? byKeyboard : matches(selector),
        );
        map.focus();
    };

    it("用键盘移进来、什么都没选中时，地图四周围一圈", async () => {
        const desk = await openDesk(atlasOf(18));
        expect(framed(desk)).toBe(false);
        enter(desk, true);
        expect(framed(desk)).toBe(true);
        desk.map.blur();
        expect(framed(desk)).toBe(false);
    });

    it("选中一篇就不围，那个点自己有焦点样子；退回来再围上", async () => {
        const desk = await openDesk(atlasOf(18));
        enter(desk, true);
        await press("ArrowRight");
        expect(panel()).toBeTruthy();
        expect(framed(desk)).toBe(false);
        await press("Escape");
        expect(framed(desk)).toBe(true);
    });

    it("点过地图再按键，不围", async () => {
        const desk = await openDesk(atlasOf(18));
        enter(desk, false);
        await desk.click(water(desk));
        await press("0");
        expect(framed(desk)).toBe(false);
    });
});
