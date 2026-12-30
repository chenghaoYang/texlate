// 写中文文案时照常在字母、数字旁边打空格，取用时统一去掉：界面上的间隙由样式的
// text-autospace 给，手打的空格更宽，同一行里混着两种就看得出来。

import { tidySpaces } from "../text/typeset";

const plain = (value: object): boolean =>
    Object.getPrototypeOf(value) === Object.prototype;

/** 整理一份文案，包括插值之后的结果；文案以外的东西原样返回 */
export function tidyCopy<T>(copy: T): T {
    if (typeof copy === "string") return tidySpaces(copy) as T;
    if (typeof copy === "function")
        return ((...args: unknown[]) =>
            tidyCopy((copy as (...args: unknown[]) => unknown)(...args))) as T;
    if (Array.isArray(copy)) return copy.map(tidyCopy) as T;
    if (copy && typeof copy === "object" && plain(copy))
        return Object.fromEntries(
            Object.entries(copy).map(([key, value]) => [key, tidyCopy(value)]),
        ) as T;
    return copy;
}
