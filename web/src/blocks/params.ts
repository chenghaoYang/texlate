// 小模型的参数：滑杆上的位置与实际取值互换。不依赖 DOM。

import type { ExplorerBlock } from "../api/client";
import { compile } from "./expr";
import { num, roundStep, withUnit } from "./numbers";

export type Input = ExplorerBlock["inputs"][number];
export type Values = Record<string, number>;

/** 图下固定写着这么一行，助手在说明里又写一遍的去掉 */
const DERIVED =
    /(^|[。！？\n])\s*\**(?:按公式推算[，,]\s*(?:不是|并非)论文实测(?:值|结果|数据)?|Computed from the formula, not measured in the paper)\**[。.]?\**\s*/giu;
export const explained = ({ text }: ExplorerBlock): string =>
    text.replace(DERIVED, "$1");

/** 论文里的取值 */
export const givenOf = ({ inputs }: ExplorerBlock): Values =>
    Object.fromEntries(inputs.map(({ id, value }) => [id, value]));

/** 曲线的横轴；只有一个参数时不用写明，参数多又没写明就不画曲线 */
export const acrossOf = ({ inputs, x }: ExplorerBlock): Input | undefined =>
    inputs.find(({ id }) => id === x) ??
    (inputs.length === 1 ? inputs[0] : undefined);

/** 按公式算出一个结果；算不出来时为空 */
export function modelOf({
    inputs,
    outputs,
}: ExplorerBlock): (id: string, values: Values) => number | undefined {
    const names = inputs.map(({ id }) => id);
    const formulas = new Map(
        outputs.map(({ id, expr }) => [id, compile(expr, names)]),
    );
    return (id, values) => formulas.get(id)?.(values);
}

export const logarithmic = (input: Input): boolean =>
    input.scale === "log" && input.min > 0;

/** 数值在滑杆上的位置，0 到 1 */
export const shareOf = (input: Input, value: number): number =>
    logarithmic(input)
        ? Math.log(value / input.min) / Math.log(input.max / input.min)
        : (value - input.min) / (input.max - input.min);

export const valueAt = (input: Input, share: number): number =>
    logarithmic(input)
        ? input.min * (input.max / input.min) ** share
        : input.min + share * (input.max - input.min);

/** 写明的步长合不合用。没写时补上的是 1：0 到 1 之间的参数就只够停在两头，论文的取值
 *  也落不上去 */
function fits({ min, max, step, value }: Input): boolean {
    const at = (value - min) / step;
    return (
        step > 0 &&
        (max - min) / step >= 2 &&
        Math.abs(at - Math.round(at)) < 1e-6
    );
}

/** 一格多大。步长不合用时按区间的百分之一走，本来数整数的仍数整数 */
function strideOf(input: Input): number {
    if (fits(input)) return input.step;
    const { min, max, value } = input;
    const fine = roundStep(max - min, 100);
    const whole = max - min > 1 && [min, max, value].every(Number.isInteger);
    return whole ? Math.max(1, fine) : fine;
}

/** 落在步长上、不越界的取值；对数参数的步长不合用时取两位有效数字 */
export function snap(input: Input, value: number): number {
    const { min, max } = input;
    const step = strideOf(input);
    const on =
        logarithmic(input) && !fits(input)
            ? value.toPrecision(2)
            : (min + Math.round((value - min) / step) * step).toPrecision(12);
    return Math.max(min, Math.min(max, Number(on)));
}

const WAYS: Record<string, number> = {
    ArrowRight: 1,
    ArrowUp: 1,
    ArrowLeft: -1,
    ArrowDown: -1,
};

/** 方向键走一格后的取值；对数参数的一格太小，至少走一成。别的键返回空 */
export function nudged(
    input: Input,
    value: number,
    e: KeyboardEvent,
): number | undefined {
    if (e.metaKey || e.ctrlKey || e.altKey || !(e.key in WAYS))
        return undefined;
    const step = fits(input) || !logarithmic(input) ? strideOf(input) : 0;
    const stride = logarithmic(input) ? Math.max(step, value * 0.1) : step;
    return snap(input, value + WAYS[e.key] * stride);
}

/** 参数连同单位的写法 */
export const show = (input: Input, value: number): string =>
    withUnit(num(value), input.unit);

/** 三到四位有效数字，够比较又不显得假精确 */
export const tidy = (value: number): string =>
    num(Number(value.toPrecision(Math.abs(value) >= 1000 ? 4 : 3)));
