// 折线图：线尾直接写名字，竖线吸附到最近的横坐标，每条线上同时亮出当时的数值。

import { createMemo, For, Show } from "solid-js";
import type { LinesBlock } from "../api/client";
import Chart, { type Readout } from "./Chart";
import { createFocus, createWidth } from "./focus";
import {
    betterOf,
    decimals,
    gap,
    linear,
    log,
    num,
    short,
    yearOf,
    type Scale,
} from "./numbers";
import { distinct, nearest, spread, textWidth } from "./plot";
import { s } from "./strings";

const HUES = [255, 45, 165, 85];
const TOP = 14;
const BOTTOM = 26;
const FONT = 12;

/** 横轴：数值走坐标，日期按真实间隔，其余类别等距排开 */
export function horizontal(block: LinesBlock): {
    /** 每个不同的横坐标，从左到右 */
    stops: { key: string; label: string; at: number }[];
    ticks: { label: string; at: number }[];
} {
    const raw = distinct(
        block.series.flatMap((line) => line.points.map((p) => String(p.x))),
    );
    const numeric = raw.map(Number);
    const plain =
        block.x_scale !== "category" && numeric.every(Number.isFinite);
    const years = plain ? [] : raw.map((x) => yearOf(x) ?? NaN);
    const dated = !plain && years.every(Number.isFinite);
    const values = plain ? numeric : dated ? years : raw.map((_, i) => i);
    const scale: Scale | undefined =
        plain && block.x_scale === "log" && Math.min(...values) > 0
            ? log(values)
            : undefined;
    const low = Math.min(...values);
    const span = Math.max(...values) - low || 1;
    const at = (value: number) =>
        scale ? scale.at(value) : raw.length < 2 ? 0.5 : (value - low) / span;
    const digits = plain ? undefined : 0;
    const stops = raw
        .map((key, i) => ({
            key,
            label: plain ? short(values[i], digits) : key,
            at: at(values[i]),
        }))
        .sort((a, b) => a.at - b.at);
    // 点不多时刻度就用数据自己的横坐标，多了才取整数刻度
    if (stops.length <= 9 || !plain) return { stops, ticks: stops };
    const marks = (scale ?? linear(values)).ticks.filter(
        (tick) => tick >= low && tick <= low + span,
    );
    return {
        stops,
        ticks: marks.map((tick) => ({ label: short(tick), at: at(tick) })),
    };
}

/** 放不下的刻度隔一个或几个去掉，首尾优先 */
export function thin<T extends { label: string; at: number }>(
    ticks: T[],
    width: number,
): T[] {
    for (let every = 1; every <= ticks.length; every++) {
        const kept = ticks.filter((_, i) => i % every === 0);
        const clear = kept.every((tick, i) => {
            const next = kept[i + 1];
            return (
                !next ||
                (next.at - tick.at) * width >
                    (textWidth(tick.label, 11) + textWidth(next.label, 11)) /
                        2 +
                        8
            );
        });
        if (clear) return kept;
    }
    return ticks.slice(0, 1);
}

export default function Lines(props: { block: LinesBlock }) {
    let plot!: HTMLDivElement;
    const width = createWidth(() => plot);
    const focus = createFocus();
    const series = () => props.block.series;
    const height = () =>
        Math.round(Math.max(190, Math.min(320, width() * 0.44)));

    const axis = createMemo(() => horizontal(props.block));
    const values = createMemo(() =>
        series().flatMap((line) => line.points.map((point) => point.y)),
    );
    const digits = createMemo(() => decimals(values()));
    const y = createMemo(() => linear(values()));
    const tickText = createMemo(() => {
        const places = decimals(y().ticks);
        return y().ticks.map((tick) => short(tick, places));
    });

    const lead = createMemo(() =>
        series().length === 1
            ? 0
            : series().findIndex((line) => line.highlight),
    );
    const colored = () => lead() < 0 && series().length <= HUES.length;

    const left = createMemo(
        () => Math.max(...tickText().map((text) => textWidth(text, 11))) + 10,
    );
    const right = createMemo(() => {
        const names = Math.max(
            ...series().map((line) => textWidth(line.name, FONT)),
        );
        return Math.min(names + 14, Math.max(76, width() * 0.27));
    });
    const inner = () => Math.max(60, width() - left() - right());
    const px = (share: number) => left() + share * inner();
    const py = (value: number) =>
        TOP + (1 - y().at(value)) * (height() - TOP - BOTTOM);

    /** 每条线按横坐标排好的点；同一处有多个值时取最后一个 */
    const paths = createMemo(() =>
        series().map((line) => {
            const place = new Map(
                axis().stops.map((stop, i) => [stop.key, i] as const),
            );
            return line.points
                .map((point) => ({
                    stop: place.get(String(point.x))!,
                    y: point.y,
                }))
                .sort((a, b) => a.stop - b.stop);
        }),
    );
    const cell = (line: number, stop: number) =>
        paths()[line].find((point) => point.stop === stop);

    const draw = (points: ReturnType<typeof paths>[number]) =>
        points
            .map((point, i) => {
                const x = px(axis().stops[point.stop].at).toFixed(1);
                return `${i ? "L" : "M"}${x} ${py(point.y).toFixed(1)}`;
            })
            .join("");

    // 名字写在线尾，挤在一起时上下让开
    const names = createMemo(() =>
        spread(
            paths().map((points) => py(points.at(-1)!.y)),
            17,
            TOP,
            height() - BOTTOM,
        ),
    );

    const hue = (line: number) =>
        colored() ? { "--hue": HUES[line] } : undefined;
    /** 读数以突出的那条为主，没有突出时取这里最高的一条 */
    const main = (stop: number) => {
        const here = series()
            .map((_, i) => i)
            .filter((i) => cell(i, stop));
        if (here.includes(lead())) return lead();
        return here.reduce(
            (best, i) => (cell(i, stop)!.y > cell(best, stop)!.y ? i : best),
            here[0],
        );
    };
    const unit = () => (/(%|％)/.test(props.block.y_label) ? "%" : "");

    const readout = (): Readout | undefined => {
        const stop = focus.at();
        if (!axis().stops[stop]) return undefined;
        const line = main(stop);
        const value = cell(line, stop)!.y;
        const others = series()
            .map((_, i) => i)
            .filter((i) => i !== line && cell(i, stop));
        const rival = others.reduce<number | undefined>(
            (best, i) =>
                best === undefined || cell(i, stop)!.y > cell(best, stop)!.y
                    ? i
                    : best,
            undefined,
        );
        const diff = rival === undefined ? 0 : value - cell(rival, stop)!.y;
        const by = gap(diff, unit(), s.points, digits());
        const name = rival === undefined ? "" : series()[rival].name;
        return {
            value: num(value, digits()) + unit(),
            name: [
                series()[line].name,
                [axis().stops[stop].label, props.block.x_label]
                    .filter(Boolean)
                    .join(" "),
            ].join(" · "),
            note: !name
                ? undefined
                : diff > 0
                  ? s.more(name, by)
                  : diff < 0
                    ? s.less(name, by)
                    : s.same(name),
        };
    };
    const rest = () => {
        const better = betterOf(props.block.y_label);
        return [
            props.block.y_label,
            better === "higher" ? s.higher : better === "lower" ? s.lower : "",
            y().min > 0 ? s.axisFrom(tickText()[0]) : "",
        ]
            .filter(Boolean)
            .join(" · ");
    };

    const aim = (e: PointerEvent) => {
        const box = plot.getBoundingClientRect();
        const share = (e.clientX - box.left - left()) / inner();
        focus.hover(
            nearest(
                axis().stops.map((stop) => stop.at),
                share,
            ),
        );
    };

    return (
        <Chart
            kind="lines"
            icon="chartLine"
            title={props.block.title}
            rest={rest()}
            readout={readout()}
            data={{
                columns: [
                    props.block.x_label || "x",
                    ...series().map((line) => line.name),
                ],
                rows: axis().stops.map((stop, i) => [
                    stop.label,
                    ...series().map((_, line) => {
                        const point = cell(line, i);
                        return point ? num(point.y, digits()) : "—";
                    }),
                ]),
            }}
            note={props.block.note}
            cite={props.block.cite}
            onKey={(e) => focus.key(e, axis().stops.length)}
            onLeave={() => focus.hover(-1)}
            onBlur={focus.clear}
        >
            <div
                ref={(el) => (plot = el)}
                class="bk-canvas"
                style={{ height: `${height()}px` }}
                onPointerMove={aim}
                onClick={() => focus.pin(focus.at())}
            >
                <svg width={width()} height={height()} aria-hidden="true">
                    <For each={y().ticks}>
                        {(tick) => (
                            <line
                                class="bk-grid"
                                classList={{ base: tick === 0 }}
                                x1={left()}
                                x2={left() + inner()}
                                y1={Math.round(py(tick)) + 0.5}
                                y2={Math.round(py(tick)) + 0.5}
                            />
                        )}
                    </For>
                    <Show when={axis().stops[focus.at()]}>
                        {(stop) => (
                            <line
                                class="bk-rule"
                                x1={px(stop().at)}
                                x2={px(stop().at)}
                                y1={TOP - 6}
                                y2={height() - BOTTOM}
                            />
                        )}
                    </Show>
                    <g class="bk-reveal">
                        <For each={series()}>
                            {(line, i) => (
                                <g
                                    class="bk-line"
                                    classList={{
                                        lead: i() === lead(),
                                        hued: colored(),
                                    }}
                                    style={hue(i())}
                                >
                                    <path d={draw(paths()[i()])} />
                                    <For each={paths()[i()]}>
                                        {(point) => (
                                            <Show
                                                when={
                                                    point.stop === focus.at() ||
                                                    line.points.length <= 12
                                                }
                                            >
                                                <circle
                                                    classList={{
                                                        on:
                                                            point.stop ===
                                                            focus.at(),
                                                    }}
                                                    cx={px(
                                                        axis().stops[point.stop]
                                                            .at,
                                                    )}
                                                    cy={py(point.y)}
                                                    r={
                                                        point.stop ===
                                                        focus.at()
                                                            ? 4.5
                                                            : 2.5
                                                    }
                                                />
                                            </Show>
                                        )}
                                    </For>
                                </g>
                            )}
                        </For>
                    </g>
                </svg>
                <For each={tickText()}>
                    {(text, i) => (
                        <span
                            class="bk-tick y"
                            style={{
                                top: `${py(y().ticks[i()])}px`,
                                width: `${left() - 10}px`,
                            }}
                        >
                            {text}
                        </span>
                    )}
                </For>
                <For each={thin(axis().ticks, inner())}>
                    {(tick) => (
                        <span
                            class="bk-tick x"
                            style={{ left: `${px(tick.at)}px` }}
                        >
                            {tick.label}
                        </span>
                    )}
                </For>
                <For each={series()}>
                    {(line, i) => (
                        <span
                            class="bk-end"
                            classList={{
                                lead: i() === lead(),
                                hued: colored(),
                            }}
                            style={{
                                ...hue(i()),
                                left: `${px(axis().stops[paths()[i()].at(-1)!.stop].at) + 9}px`,
                                top: `${names()[i()]}px`,
                                "max-width": `${right() - 9}px`,
                            }}
                            title={line.name}
                        >
                            {line.name}
                        </span>
                    )}
                </For>
            </div>
            <Show when={props.block.x_label}>
                <p class="bk-axis" style={{ "padding-left": `${left()}px` }}>
                    {props.block.x_label}
                    {props.block.x_scale === "log" ? ` · ${s.logAxis}` : ""}
                </p>
            </Show>
        </Chart>
    );
}
