import { describe, expect, it } from "vitest";
import type { Story } from "../api/client";
import { compose, type Frame } from "../art/compose";
import { matchOf } from "../art/paper";
import type { Sheet } from "../art/scene";
import { staircase } from "../explore/today/cuts";
import { overStairs } from "../explore/today/numeral";
import {
    flightOf,
    groundOf,
    MARGIN,
    type Flight,
    type Place,
} from "../explore/today/stairs";

const flightWith = (
    values: number[],
    lead: number,
    beside?: number[],
): Flight | undefined =>
    flightOf({
        values: values.map((value, i) => ({
            label: `第${i}级`,
            value,
            shown: `${value}×`,
            lead: i === lead,
        })) as Story["values"],
        beside: beside
            ? { label: "对照", values: beside, shown: `${beside[lead]}×` }
            : null,
    } as Story);

/** 实测过的几种走势：越来越高、标题说的不是最高那级、越来越低、都差不多高 */
const CASES = {
    升: { title: "728×", values: [9, 81, 422, 728], lead: 3 },
    非最高: { title: "28.4%", values: [23.1, 24.4, 28.4, 43.1], lead: 2 },
    降: { title: "9ms", values: [360, 120, 41, 9], lead: 3 },
    平: {
        title: "97.1%",
        values: [97.5, 97.3, 97.1, 95.2, 91, 81.4],
        lead: 2,
    },
};
const CARD: Frame = { width: 401, height: 534, plate: 0.24 };
const WIDE: Frame = { width: 696, height: 534, plate: 0 };
const PLATE: Frame = { width: 400, height: 816, plate: 0 };

/** 没有画布，照窄体字大概的宽度估；wide 是一个字有几个字号宽 */
const measuring = (wide: number) => (text: string) =>
    [...text].reduce(
        (em, char) => em + (/[.,]/.test(char) ? wide / 2 : wide),
        0,
    );

interface Box {
    x: number;
    y: number;
    w: number;
    h: number;
}
const boxOf = (path: string): Box => {
    const points = [...path.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map(
        ([, x, y]) => [Number(x), Number(y)],
    );
    const [xs, ys] = [0, 1].map((i) => points.map((point) => point[i]));
    const [x, y] = [Math.min(...xs), Math.min(...ys)];
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
};
const cuts = (sheet: Sheet) => (sheet.cut ?? []).map(boxOf);

function cut(
    flight: Flight,
    frame: Frame,
    place: Place,
    title = "",
    measure = measuring(0.55),
) {
    const { sheets, hue } = compose(
        { motif: "field", hue: 85, seed: 7 },
        frame,
        staircase(
            flight,
            (scene) => {
                const ground = groundOf(scene, place, flight.stairs.length);
                const left = Math.min(MARGIN, ground.left);
                return title
                    ? overStairs(title, flight, ground, left, measure)
                    : { ground };
            },
            "light",
        ),
    );
    const whole = sheets.filter(({ cut }) => cut);
    return {
        hue,
        sheets,
        /** 最前一层，它的开口决定每级看上去多高 */
        front: whole.at(-1)!,
        deeper: whole.slice(0, -1),
        patch: sheets.find(({ rests, hue }) => rests && hue === undefined),
        rail: sheets.find((sheet) => sheet.hue !== undefined),
    };
}

describe("按数值剪的台阶", () => {
    it.each(Object.entries(CASES))(
        "%s：每级的高度和数值成正比，从零起",
        (_, { title, values, lead }) => {
            const flight = flightWith(values, lead)!;
            for (const [frame, place, text] of [
                [CARD, "over", title],
                [WIDE, "beside", title],
                [PLATE, "page", ""],
            ] as const) {
                const steps = cuts(cut(flight, frame, place, text).front);
                const each = steps.map(({ h }, i) => h / values[i]);
                for (const one of each) expect(one / each[0]).toBeCloseTo(1, 1);
                // 都站在同一条地面上
                const feet = steps.map(({ y, h }) => y + h);
                for (const foot of feet) expect(foot).toBeCloseTo(feet[0], 1);
            }
        },
    );

    it("往里的几层上下都藏在最前一层后面，看不出第二个高度", () => {
        const { front, deeper } = cut(
            flightWith(CASES.升.values, 3)!,
            CARD,
            "over",
            "728×",
        );
        const steps = cuts(front);
        for (const sheet of deeper)
            for (const hole of cuts(sheet)) {
                const step = steps.find(
                    ({ x, w }) => hole.x > x && hole.x + hole.w < x + w,
                )!;
                expect(hole.y).toBeLessThan(step.y);
                expect(hole.y + hole.h).toBeGreaterThan(step.y + step.h);
            }
    });

    it("只有标题说的那级剪到最底下，露出和数字一样的颜色", () => {
        const { deeper, front } = cut(
            flightWith(CASES.非最高.values, 2)!,
            CARD,
            "over",
            "28.4%",
        );
        expect(cuts(front)).toHaveLength(4);
        const [deepest] = deeper;
        expect(cuts(deepest)).toHaveLength(1);
        const [hole] = cuts(deepest);
        const lead = cuts(front)[2];
        expect(hole.x).toBeGreaterThan(lead.x);
        expect(hole.x + hole.w).toBeLessThan(lead.x + lead.w);
    });

    it.each(Object.entries(CASES))(
        "%s：卡片和字各宽多少，大数字和单位底下的颜色都不碰台阶",
        (_, { title, values, lead }) => {
            const flight = flightWith(values, lead)!;
            const hits: string[] = [];
            let smallest = Infinity;
            for (const [frame, place] of [
                [CARD, "over"],
                [{ ...CARD, width: 340 }, "over"],
                [WIDE, "beside"],
                [{ ...WIDE, width: 620 }, "beside"],
                [{ ...WIDE, width: 900 }, "beside"],
            ] as const)
                for (let wide = 0.45; wide < 0.7; wide += 0.01) {
                    const measure = measuring(wide);
                    const { front, patch } = cut(
                        flight,
                        frame,
                        place,
                        title,
                        measure,
                    );
                    const { runs } = front.letters!;
                    smallest = Math.min(smallest, runs[0].size);
                    const letters = runs.map(
                        ({ text, at: [x, y], size }): Box => ({
                            x,
                            y: y - size * 0.72,
                            w: measure(text) * size,
                            h: size * 0.72,
                        }),
                    );
                    const steps = cuts(front);
                    for (const box of [...letters, ...patch!.solid.map(boxOf)])
                        steps.forEach((step, i) => {
                            const across =
                                box.x < step.x + step.w &&
                                box.x + box.w > step.x;
                            if (across && box.y + box.h >= step.y)
                                hits.push(`${frame.width} ${wide} 第${i}级`);
                        });
                }
            expect(hits).toEqual([]);
            // 也没有因此小得看不清
            expect(smallest).toBeGreaterThan(18);
        },
    );

    it("对照线的正中就是它的数值，颜色不和点睛色混", () => {
        const beside = [2, 2.5, 2.5, 364];
        const { front, rail, hue } = cut(
            flightWith(CASES.升.values, 3, beside)!,
            PLATE,
            "page",
        );
        const steps = cuts(front);
        const base = steps[0].y + steps[0].h;
        const unit = steps[3].h / 728;
        rail!.solid.map(boxOf).forEach(({ y, h }, i) => {
            expect((base - (y + h / 2)) / unit).toBeCloseTo(beside[i], 0);
        });
        const { accent, third } = matchOf(hue);
        expect(rail!.hue).toBe(third);
        expect(third).not.toBe(accent);
    });

    it("对照比每一级都高时，按它定满高", () => {
        const { front, rail } = cut(
            flightWith([10, 20], 1, [40, 40])!,
            PLATE,
            "page",
        );
        const [low, high] = cuts(front);
        const line = boxOf(rail!.solid[0]);
        const base = high.y + high.h;
        expect(high.h / (base - (line.y + line.h / 2))).toBeCloseTo(0.5, 2);
        expect(low.h / high.h).toBeCloseTo(0.5, 2);
    });

    it("没有一组数，或者全是零，就照旧只剪数字", () => {
        expect(flightWith([], 0)).toBeUndefined();
        expect(flightWith([7], 0)).toBeUndefined();
        expect(flightWith([0, 0, 0], 0)).toBeUndefined();
        expect(flightWith([0, 3, 9], 2)!.stairs[0].share).toBe(0);
    });
});
