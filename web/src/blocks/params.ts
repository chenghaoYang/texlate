// 小模型的参数：滑杆上的位置与实际取值互换。不依赖 DOM。

import type { ExplorerBlock } from "../api/client";
import { num } from "./numbers";

export type Input = ExplorerBlock["inputs"][number];
export type Values = Record<string, number>;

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

/** 落在步长上、不越界的取值 */
export function snap(input: Input, value: number): number {
    const steps = Math.round((value - input.min) / input.step);
    return Math.max(
        input.min,
        Math.min(
            input.max,
            Number((input.min + steps * input.step).toPrecision(12)),
        ),
    );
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
    const stride = logarithmic(input)
        ? Math.max(input.step, value * 0.1)
        : input.step;
    return snap(input, value + WAYS[e.key] * stride);
}

/** 三到四位有效数字，够比较又不显得假精确 */
export const tidy = (value: number): string =>
    num(Number(value.toPrecision(Math.abs(value) >= 1000 ? 4 : 3)));
