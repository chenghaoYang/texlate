// 横轴：折线图的横坐标怎样排开，放不下的刻度留哪几个。不依赖 DOM。

import type { LinesBlock } from "../api/client";
import {
    areYears,
    linear,
    log,
    num,
    short,
    yearOf,
    type Scale,
} from "./numbers";
import { distinct, textWidth } from "./plot";

interface Tick {
    label: string;
    at: number;
}
export interface Stop extends Tick {
    /** 数据里原来的写法，用来找回那一点 */
    key: string;
}

/** 横轴：数值走坐标，日期按真实间隔，其余类别等距排开 */
export function horizontal(block: LinesBlock): {
    /** 每个不同的横坐标，从左到右 */
    stops: Stop[];
    ticks: Tick[];
} {
    const raw = distinct(
        block.series.flatMap((line) => line.points.map((p) => String(p.x))),
    );
    const numeric = raw.map(Number);
    const plain =
        block.x_scale !== "category" && numeric.every(Number.isFinite);
    const calendar = plain && areYears(numeric);
    const dates = plain ? [] : raw.map((x) => yearOf(x) ?? NaN);
    const dated = !plain && dates.every(Number.isFinite);
    const values = plain ? numeric : dated ? dates : raw.map((_, i) => i);
    const scale: Scale | undefined =
        plain && block.x_scale === "log" && Math.min(...values) > 0
            ? log(values)
            : undefined;
    const low = Math.min(...values);
    const span = Math.max(...values) - low || 1;
    const at = (value: number) =>
        scale ? scale.at(value) : raw.length < 2 ? 0.5 : (value - low) / span;
    const written = (value: number, brief: (value: number) => string) =>
        calendar ? String(value) : brief(value);
    const stops = raw
        .map((key, i) => ({
            key,
            label: plain ? written(values[i], num) : key,
            at: at(values[i]),
            value: values[i],
        }))
        .sort((a, b) => a.at - b.at);
    // 点不多时刻度就用数据自己的横坐标，多了才取整数刻度
    if (!plain || stops.length <= 9)
        return {
            stops,
            ticks: stops.map(({ label, at, value }) => ({
                label: plain ? written(value, short) : label,
                at,
            })),
        };
    const marks = (scale ?? linear(values)).ticks.filter(
        (tick) =>
            tick >= low &&
            tick <= low + span &&
            (!calendar || Number.isInteger(tick)),
    );
    return {
        stops,
        ticks: marks.map((tick) => ({
            label: written(tick, short),
            at: at(tick),
        })),
    };
}

/** 放不下的刻度去掉几个：等距的隔几个留一个；疏密不均的先留两头，中间从疏的一头起能放就放 */
export function thin<T extends Tick>(ticks: T[], width: number): T[] {
    const apart = (a: Tick, b: Tick) =>
        Math.abs(b.at - a.at) * width >
        (textWidth(a.label, 11) + textWidth(b.label, 11)) / 2 + 8;
    const clear = (list: T[]) =>
        list.every((tick, i) => !i || apart(list[i - 1], tick));
    if (clear(ticks)) return ticks;
    const steps = ticks.slice(1).map((tick, i) => tick.at - ticks[i].at);
    if (Math.max(...steps) - Math.min(...steps) < 1e-6) {
        for (let every = 2; every < ticks.length; every++) {
            const kept = ticks.filter((_, i) => i % every === 0);
            if (clear(kept)) return kept;
        }
        return ticks.slice(0, 1);
    }
    const [first, last] = [ticks[0], ticks[ticks.length - 1]];
    if (!apart(first, last)) return [first];
    const dense = steps[0] <= steps[steps.length - 1];
    const between = ticks.slice(1, -1);
    const kept = [first, last];
    for (const tick of dense ? between.reverse() : between)
        if (kept.every((other) => apart(tick, other))) kept.push(tick);
    return kept.sort((a, b) => a.at - b.at);
}
