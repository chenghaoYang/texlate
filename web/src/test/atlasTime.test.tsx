// @vitest-environment jsdom
// 按时间和种类筛选：时间条、播放、四季度小图、图例和列表，几处说的是同一批论文。
import { createRoot } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Atlas } from "../api/client";
import { createModel } from "../explore/atlas/model";
import { createPlayer } from "../explore/atlas/play";
import { atlasOf, sketch, surveyOf } from "./_atlas";
import { openDesk, pass, press, pretendScreen, reshape } from "./_atlasDesk";
import { unmountLast } from "./helpers";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

beforeEach(() => pretendScreen());
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

const $ = <T extends HTMLElement = HTMLElement>(css: string) =>
    document.querySelector<T>(css) ?? undefined;
const all = <T extends HTMLElement = HTMLElement>(css: string) => [
    ...document.querySelectorAll<T>(css),
];
const button = (name: string) =>
    all("button").find((el) =>
        (el.getAttribute("aria-label") ?? el.textContent).startsWith(name),
    );
const tap = async (name: string) => {
    button(name)!.click();
    await pass();
};

/** 2026 年 1 到 6 月每月两篇，一篇在库、一篇是新论文；另有一篇没有日期 */
const halfYear = () =>
    sketch({
        papers: {
            ...Object.fromEntries(
                ["1", "2", "3", "4", "5", "6"].flatMap((month) => {
                    const card = { published: `2026-0${month}-10` };
                    return [
                        [`库${month}`, { card }],
                        [`新${month}`, { card, kind: "candidate" as const }],
                    ];
                }),
            ),
            无日期: { year: null },
        },
    });

/** 图重画过，换上新的一张 */
async function redraw(atlas: Atlas) {
    unmountLast();
    await openDesk(atlas, { resume: true });
}

/** 时间条左边写着的：哪段时间，多少篇 */
const reading = () => [
    $(".atlas-strip-reading strong")!.textContent,
    Number.parseInt($(".atlas-strip-reading span")!.textContent),
];
/** 换成列表看一眼，在场的是哪几篇 */
async function listed(): Promise<string[]> {
    await press("L");
    const titles = all("[role=option] b").map((el) => el.textContent);
    await press("L");
    return titles.sort();
}

/** 时间条从 2025 年 7 月到 2026 年 6 月，每个月画成 10 像素宽 */
const MAY = 105;
const at = (month: number) => MAY + (month - 5) * 10;
async function point(type: string, clientX: number, buttons = 1) {
    const track = $(".atlas-strip-track")!;
    track.setPointerCapture = () => {};
    track.getBoundingClientRect = () => new DOMRect(0, 0, 120, 40);
    track.dispatchEvent(
        new PointerEvent(type, {
            clientX,
            buttons,
            isPrimary: true,
            bubbles: true,
        }),
    );
    await pass(20);
}
/** 从一个月拖到另一个月；只给一个就是点按 */
async function drag(from: number, to = from) {
    await point("pointerdown", at(from));
    if (to !== from) await point("pointermove", at(to));
    await point("pointerup", at(to), 0);
}

describe("时间条", () => {
    it("拖出一段只看这一段，没有日期的不在场；点全部时间就回来", async () => {
        await openDesk(halfYear());
        expect(reading()).toEqual(["全部时间", 12]);
        expect($(".atlas-strip-reading em")!.textContent).toContain("1 篇");
        await drag(1, 3);
        expect(reading()).toEqual(["2026 年 1 至 3 月", 6]);
        expect(await listed()).toEqual(
            ["库1", "库2", "库3", "新1", "新2", "新3"].sort(),
        );
        await tap("全部时间");
        expect(reading()).toEqual(["全部时间", 12]);
        expect(await listed()).toContain("无日期");
    });

    it("往回拖也一样；点一个月只看那个月，再点一次放开", async () => {
        await openDesk(halfYear());
        await drag(4, 2);
        expect(reading()).toEqual(["2026 年 2 至 4 月", 6]);
        await drag(6);
        expect(reading()).toEqual(["2026 年 6 月", 2]);
        await drag(6);
        expect(reading()).toEqual(["全部时间", 12]);
    });

    it("拖住这一段整个平移，长短不变，到头就停", async () => {
        await openDesk(halfYear());
        await drag(1, 2);
        await drag(2, 4);
        expect(reading()).toEqual(["2026 年 3 至 4 月", 4]);
        await point("pointerdown", at(3));
        await point("pointermove", at(3) + 500);
        await point("pointerup", at(3) + 500, 0);
        expect(reading()).toEqual(["2026 年 5 至 6 月", 4]);
    });

    it("两头能用方向键挪，读屏听得到是几月；地图上的选中不跟着动", async () => {
        await openDesk(halfYear());
        const [from, to] = all("[role=slider]");
        from.focus();
        expect(from.getAttribute("aria-valuetext")).toBe("2025 年 7 月");
        for (let i = 0; i < 9; i++) await press("ArrowRight");
        expect(from.getAttribute("aria-valuetext")).toBe("2026 年 4 月");
        to.focus();
        await press("ArrowLeft");
        expect(reading()).toEqual(["2026 年 4 至 5 月", 4]);
        // 两头不会交错
        await press("Home");
        expect(reading()).toEqual(["2026 年 4 月", 2]);
        expect($(".atlas-panel")).toBeUndefined();
        await press("End");
        from.focus();
        await press("Home");
        expect(reading()).toEqual(["全部时间", 12]);
    });

    it("从一月开始的一年，也写着是哪一年", async () => {
        const card = { published: "2026-12-10" };
        await openDesk(sketch({ papers: { 只有这篇: { card } } }));
        expect(
            all(".atlas-strip-years span").map((el) => el.textContent),
        ).toEqual(["2026"]);
    });

    it("指着一个月，读数换成那个月的；移开就还原", async () => {
        await openDesk(halfYear());
        await point("pointermove", at(5), 0);
        expect(reading()).toEqual(["2026 年 5 月", 2]);
        $(".atlas-strip-track")!.dispatchEvent(
            new PointerEvent("pointerleave"),
        );
        expect(reading()).toEqual(["全部时间", 12]);
    });
});

describe("播放", () => {
    // 不开地图：从头播到尾有五百多帧，每帧都排一遍字要好几秒
    it("论文按先后出现，播完回到全部", () =>
        createRoot((dispose) => {
            const { chart } = surveyOf(halfYear());
            const model = createModel(() => chart);
            const player = createPlayer(model);
            const total = model.present().size;
            const counts: number[] = [];
            player.toggle();
            while (player.playing()) {
                vi.advanceTimersToNextFrame();
                counts.push(model.present().size);
            }
            expect(counts.pop()).toBe(total);
            expect(counts).toEqual([...counts].sort((a, b) => a - b));
            expect(counts[0]).toBeLessThanOrEqual(2);
            expect(new Set(counts).size).toBeGreaterThan(4);
            dispose();
        }));

    it("停在半途，再按接着走；Esc 退出播放", async () => {
        await openDesk(halfYear());
        await tap("按时间先后播放");
        await pass(1000);
        await tap("停在这里");
        const [month, count] = reading();
        expect(month).not.toBe("全部时间");
        await pass(300);
        expect(reading()).toEqual([month, count]);
        await tap("按时间先后播放");
        expect(Number(reading()[1])).toBeGreaterThanOrEqual(Number(count));
        await press("Escape");
        expect(reading()).toEqual(["全部时间", 12]);
    });
});

describe("去掉一种论文", () => {
    it("时间条、列表和播放都只算剩下的；最后一种也去掉就全部恢复", async () => {
        await openDesk(halfYear());
        await tap("新论文");
        expect(reading()).toEqual(["全部时间", 6]);
        expect((await listed()).filter((name) => /新/.test(name))).toEqual([]);
        await point("pointermove", at(5), 0);
        expect(reading()).toEqual(["2026 年 5 月", 1]);
        await tap("你的论文");
        await point("pointermove", at(5), 0);
        expect(reading()).toEqual(["2026 年 5 月", 2]);
    });

    it("图重画后只剩去掉的那一种，照样显示，再点就从眼前的样子算起", async () => {
        await openDesk(halfYear());
        await tap("你的论文");
        await tap("你的论文");
        await tap("新论文");
        const card = { published: "2026-06-01" };
        const left = { 甲: { card, kind: "candidate" as const } };
        await redraw(sketch({ papers: left }));
        expect(await listed()).toEqual(["甲"]);
        await redraw(
            sketch({
                papers: { ...left, 乙: { card, kind: "cited" as const } },
            }),
        );
        expect(await listed()).toEqual(["乙"]);
        await tap("新论文");
        expect(await listed()).toEqual(["乙", "甲"].sort());
    });
});

describe("近四个季度", () => {
    const quarters = () => all(".atlas-quarters button[aria-pressed]");
    const counts = () =>
        quarters().map((el) =>
            Number.parseInt(el.querySelector("strong")!.textContent),
        );

    it("每张写的篇数，就是点进去看到的篇数，去掉一种论文也一样", async () => {
        await openDesk(atlasOf(57));
        await tap("近四个季度");
        const before = counts();
        await tap("新论文");
        expect(counts()).toHaveLength(4);
        expect(counts()).not.toEqual(before);
        for (const [i, count] of counts().entries()) {
            quarters()[i].click();
            await pass();
            expect(reading()[1]).toBe(count);
            expect(await listed()).toHaveLength(count);
        }
        // 再点一次放开
        quarters()[3].click();
        await pass();
        expect(reading()[0]).toBe("全部时间");
    });

    it("改了窗口宽度或换到更密的屏幕上，小图跟着重画，不被拉伸", async () => {
        await openDesk(halfYear());
        await tap("近四个季度");
        const widths = () =>
            all<HTMLCanvasElement>(".atlas-quarters canvas").map(
                ({ width }) => width,
            );
        expect(widths()).toEqual([1440, 1440, 1440, 1440]);
        await reshape({ width: 900 });
        expect(widths()).toEqual([900, 900, 900, 900]);
        await reshape({ ratio: 2 });
        expect(widths()).toEqual([1800, 1800, 1800, 1800]);
    });

    it("筛得只剩一个季度就没有可比的，小图收起；恢复以后还在", async () => {
        const card = (published: string) => ({ card: { published } });
        await openDesk(
            sketch({
                papers: {
                    甲: card("2026-05-01"),
                    乙: { ...card("2026-02-01"), kind: "candidate" },
                },
            }),
        );
        await tap("近四个季度");
        expect(counts()).toEqual([0, 0, 1, 1]);
        await tap("新论文");
        expect($(".atlas-quarters")).toBeUndefined();
        expect(button("近四个季度")).toBeUndefined();
        await tap("新论文");
        expect(counts()).toEqual([0, 0, 1, 1]);
    });
});

it("窗口矮了，行首的篇数要么每行都写，要么都不写", async () => {
    await openDesk(atlasOf(57));
    await press("2");
    const noted = () =>
        all(".atlas-tag.is-row:not([data-gone])").map(
            (row) => !!row.querySelector("small"),
        );
    expect(new Set(noted())).toEqual(new Set([true]));
    await reshape({ height: 600 });
    expect(new Set(noted())).toEqual(new Set([false]));
});

it("图重画后一篇有日期的都没有：不按时间筛，也不停在按时间排列上", async () => {
    await openDesk(halfYear());
    await press("2");
    await drag(1, 3);
    await redraw(
        sketch({ papers: { 甲: { year: null }, 乙: { year: null } } }),
    );
    expect($(".atlas-strip")).toBeUndefined();
    expect(await listed()).toEqual(["乙", "甲"].sort());
    expect($(".atlas-legend p")!.textContent).toContain("越近越像");
});
