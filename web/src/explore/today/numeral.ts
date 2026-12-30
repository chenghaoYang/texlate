// 剪成镂空字的大数字：分成数字与单位，按能用的地方定字号。

import { LETTER_FONT } from "../../art/press";
import { rect } from "../../art/shapes";
import type { Numeral } from "./cuts";
import {
    CLEAR,
    RISE,
    settle,
    type Flight,
    type Ground,
    type Room,
} from "./stairs";

/** 单位比数字小一号，数字才能更大 */
const UNIT = 0.56;
/** 数字与单位之间空出字号的几成 */
const APART = 0.05;

type Measure = (text: string) => number;

const splitNumeral = (text: string): [digits: string, unit: string] => {
    const [, digits, unit] = /^([\d.,/:~<>+−-]*)(.*)$/.exec(text)!;
    return digits ? [digits, unit.trim()] : [text, ""];
};

/** 写成「728×」这样有几个字号那么宽 */
export function widthOf(text: string, measure: Measure): number {
    const [digits, unit] = splitNumeral(text);
    return measure(digits) + (unit ? APART + measure(unit) * UNIT : 0);
}

/** 尽量写大，占满一块地方的宽或高。居中时上下也居中，靠边时和这块地方的顶平齐 */
export function setNumeral(
    text: string,
    measure: Measure,
    { side, ...box }: Room,
): Numeral {
    const [digits, unit] = splitNumeral(text);
    const total = widthOf(text, measure);
    const size = Math.min(box.w / total, box.h / RISE);
    const spare = box.w - total * size;
    const x =
        box.x + (side === "start" ? 0 : side === "end" ? spare : spare / 2);
    const y =
        side === "center"
            ? box.y + (box.h + size * RISE) / 2
            : box.y + size * RISE;
    const after = x + (measure(digits) + APART) * size;
    const small = size * UNIT;
    return {
        digits: [{ text: digits, size, at: [x, y] }],
        unit: unit ? [{ text: unit, size: small, at: [after, y] }] : [],
        // 比字大一圈，字里才不会露出更底下的颜色；往下不伸进台阶里
        patch: unit
            ? [
                  rect(
                      after - 1,
                      y - small,
                      measure(unit) * small + 2,
                      Math.min(
                          small * 1.3,
                          small + box.y + box.h - y + CLEAR - 1,
                      ),
                  ),
              ]
            : [],
    };
}

/** 数字写在台阶上方：台阶站在哪里，数字写在哪里。left 是文字的左边 */
export function overStairs(
    text: string,
    flight: Flight,
    ground: Ground,
    left: number,
    measure: Measure = letterWidth,
): { ground: Ground; numeral: Numeral } {
    const set = settle(flight, ground, widthOf(text, measure), left);
    return {
        ground: set.ground,
        numeral: setNumeral(text, measure, set.room),
    };
}

export function letterWidth(text: string): number {
    const g = document.createElement("canvas").getContext("2d");
    if (!g) return text.length * 0.5;
    g.font = LETTER_FONT(100);
    return g.measureText(text).width / 100;
}
