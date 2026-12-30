// 功能模块自带文案：strings.ts 里并排写中英两份，类型以中文为准，键不齐编译即报错。

import { currentLang } from "./index";
import { tidyCopy } from "./tidy";

type Shape<T> = {
    [K in keyof T]: T[K] extends string
        ? string
        : T[K] extends (...args: infer A) => string
          ? (...args: A) => string
          : Shape<T[K]>;
};

/** 按当前语言取一份文案。切换语言会刷新页面，因此只在模块加载时取一次。 */
export function pick<const T extends object>(zh: T, en: Shape<T>): Shape<T> {
    return currentLang() === "zh" ? (tidyCopy(zh) as Shape<T>) : en;
}
