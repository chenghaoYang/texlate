// 一张方向签抽出多高：与权重之间的换算、拖过头和塞到底，以及按键各走多少。
import { describe, expect, it } from "vitest";
import {
    amountOf,
    followed,
    heightOf,
    LEAST,
    liftAt,
    nudged,
    SUNK,
} from "../explore/interests/lift";

const at = (weight: number, muted = false) => ({ weight, muted });

describe("高度", () => {
    it("权重越大抽得越高，抽到头是 1", () => {
        const heights = [0.05, 0.3, 0.8, 1].map((w) => heightOf(at(w)));
        expect(heights).toEqual(heights.toSorted((a, b) => a - b));
        expect(heights.at(-1)).toBe(1);
    });

    it("权重再小也比静音露得多", () => {
        expect(heightOf(at(0))).toBeGreaterThan(SUNK * 2);
        expect(heightOf(at(0.9, true))).toBe(SUNK);
    });

    it("由高度算回来还是原来的权重", () => {
        for (const weight of [0.05, 0.33, 0.5, 0.87, 1])
            expect(liftAt(heightOf(at(weight)), 0.2)).toEqual(at(weight));
    });

    it("塞过最低处的一半就是静音，权重留着", () => {
        expect(liftAt(0.1, 0.8)).toEqual(at(0.8, true));
        expect(liftAt(0.15, 0.8)).toEqual(at(LEAST));
    });

    it("抽到头以后跟得越来越慢，往下最多塞到底", () => {
        expect(followed(0.6)).toBe(0.6);
        expect(followed(1.5)).toBeGreaterThan(1);
        expect(followed(1.5)).toBeLessThan(1.2);
        expect(followed(-3)).toBe(SUNK);
    });
});

it("用话说有多少", () => {
    expect([1, 0.75, 0.74, 0.45, 0.3, 0.1].map(amountOf)).toEqual([
        "more",
        "more",
        "usual",
        "usual",
        "less",
        "rare",
    ]);
});

describe("按键", () => {
    it("方向键走一小步，翻页键走一大步，不越过两头", () => {
        expect(nudged("ArrowUp", at(0.5))).toEqual(at(0.55));
        expect(nudged("ArrowDown", at(0.5))).toEqual(at(0.45));
        expect(nudged("PageUp", at(0.5))).toEqual(at(0.75));
        expect(nudged("PageUp", at(0.9))).toEqual(at(1));
        expect(nudged("PageDown", at(0.2))).toEqual(at(LEAST));
        expect(nudged("End", at(0.2, true))).toEqual(at(1));
    });

    it("最少的再往下是静音，再往上回到原来的权重", () => {
        expect(nudged("ArrowDown", at(LEAST))).toEqual(at(LEAST, true));
        expect(nudged("Home", at(0.6))).toEqual(at(0.6, true));
        expect(nudged("ArrowUp", at(0.6, true))).toEqual(at(0.6));
        expect(nudged("ArrowDown", at(0.6, true))).toEqual(at(0.6, true));
    });

    it("别的键不管", () => {
        expect(nudged("ArrowLeft", at(0.5))).toBeUndefined();
        expect(nudged("toString", at(0.5))).toBeUndefined();
    });
});
