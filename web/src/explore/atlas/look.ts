// 画布要用的几种界面颜色，从样式变量里读。

import { interfaceScheme } from "../../theme/preferences";
import { readColor } from "./paint/tones";
import type { Look } from "./stage";

export function readLook(host: Element): Look {
    const dark = interfaceScheme() === "dark";
    const css = getComputedStyle(host);
    const read = (name: string) => readColor(css.getPropertyValue(name));
    return {
        dark,
        paper: read(dark ? "--paper" : "--panel"),
        ink: read("--ink"),
        ring: read("--accent"),
    };
}
