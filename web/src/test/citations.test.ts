// destPointOf：PDF 落点的几种写法各自把横纵坐标放在哪一格。
import { describe, expect, it } from "vitest";
import { destPointOf } from "../reader/cite/citations";

const ref = { num: 7, gen: 0 };

describe("destPointOf", () => {
    it("XYZ：[ref,XYZ,left,top,zoom] → x=left y=top", () => {
        expect(destPointOf([ref, { name: "XYZ" }, 42, 700, null])).toEqual({
            ref,
            x: 42,
            y: 700,
        });
        // null-top：y 诚实缺席（整页锚近义），x 仍在
        expect(destPointOf([ref, { name: "XYZ" }, 42, null, 1])).toEqual({
            ref,
            x: 42,
            y: null,
        });
    });
    it("FitH/FitBH：[ref,fit,top] → y=top x=null", () => {
        expect(destPointOf([ref, { name: "FitH" }, 655])).toEqual({
            ref,
            x: null,
            y: 655,
        });
        expect(destPointOf([ref, { name: "FitBH" }, 640.5])).toEqual({
            ref,
            x: null,
            y: 640.5,
        });
    });
    it("FitR：[ref,fit,l,b,r,t] → y=top（5 号槽；4 号是 right 横坐标）", () => {
        expect(destPointOf([ref, { name: "FitR" }, 50, 100, 540, 700])).toEqual(
            { ref, x: null, y: 700 },
        );
    });
    it("整页型 Fit/FitV/FitB 与畸形输入 → y=null / null", () => {
        expect(destPointOf([ref, { name: "Fit" }])).toEqual({
            ref,
            x: null,
            y: null,
        });
        expect(destPointOf(null)).toBeNull();
        expect(destPointOf([])).toBeNull();
        expect(destPointOf([ref])).toBeNull();
        // NaN 防御——非数槽位归 null 不外吐
        expect(destPointOf([ref, { name: "FitH" }, "x"])).toEqual({
            ref,
            x: null,
            y: null,
        });
    });
});
