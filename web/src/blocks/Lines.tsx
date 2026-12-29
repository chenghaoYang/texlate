// 折线图：线尾直接写名字。指到哪里，最近的一条线亮起来，竖线吸附到它最近的一点。

import { createMemo, For, Show } from "solid-js";
import type { LinesBlock } from "../api/client";
import Title from "../ui/Title";
import { horizontal, thin, type Stop } from "./axis";
import Chart, { type Readout } from "./Chart";
import { createFocus, createWidth } from "./focus";
import { betterOf, decimals, gap, linear, num, tickLabels } from "./numbers";
import { linesIn, nearest, spread, textWidth } from "./plot";
import { s } from "./strings";

const HUES = [255, 45, 165, 85];
const TOP = 14;
const BOTTOM = 26;
/** 线尾的名字可以比图高出这么多 */
const OVER = 8;

/** 线尾的名字：字号、行高，离线尾多远；挪开时留出画引线的地方 */
const NAME = { size: 12, line: 15, off: 9, led: 22 };
/** 名字挪开这么多以内，看得出是哪条线的，不画引线 */
const NEAR = 7;

interface Spot {
    /** 第几个横坐标 */
    stop: number;
    y: number;
}

export default function Lines(props: { block: LinesBlock }) {
    let plot!: HTMLDivElement;
    const width = createWidth(() => plot);
    const focus = createFocus();
    const series = () => props.block.series;

    /** 线尾的名字最多占多宽，各折成几行 */
    const names = createMemo(() => {
        const most = Math.max(76, width() * (width() < 480 ? 0.34 : 0.3));
        const texts = series().map((line) => line.name);
        return {
            wide: Math.min(
                most,
                Math.max(...texts.map((text) => textWidth(text, NAME.size))),
            ),
            rows: texts.map((text) =>
                Math.min(3, linesIn(text, most, NAME.size)),
            ),
        };
    });
    const tall = (rows: number) => rows * NAME.line + 2;
    /** 图随宽度变高；名字多而长时，至少高到每个名字都写得下 */
    const height = createMemo(() =>
        Math.round(
            Math.max(
                190,
                Math.min(320, width() * 0.44),
                names().rows.reduce((sum, rows) => sum + tall(rows), 0) +
                    TOP +
                    BOTTOM -
                    2 * OVER,
            ),
        ),
    );

    const axis = createMemo(() => horizontal(props.block));
    const stops = () => axis().stops;
    const values = createMemo(() =>
        series().flatMap((line) => line.points.map((point) => point.y)),
    );
    const digits = createMemo(() => decimals(values()));
    const y = createMemo(() => linear(values()));
    const tickText = createMemo(() => tickLabels(y().ticks, true));
    const py = (value: number) =>
        TOP + (1 - y().at(value)) * (height() - TOP - BOTTOM);

    const lead = createMemo(() =>
        series().length === 1
            ? 0
            : series().findIndex((line) => line.highlight),
    );
    const colored = () => lead() < 0 && series().length <= HUES.length;
    const hue = (line: number) =>
        colored() ? { "--hue": HUES[line] } : undefined;
    /** 画的先后：突出的一条最后画，压在别的上面 */
    const order = createMemo(() => {
        const all = [...series().keys()];
        return lead() < 0
            ? all
            : [...all.filter((line) => line !== lead()), lead()];
    });

    /** 每条线按横坐标排好的点；同一处有多个值时取最后一个 */
    const paths = createMemo<Spot[][]>(() => {
        const place = new Map(stops().map((stop, i) => [stop.key, i]));
        return series().map((line) =>
            [
                ...new Map(
                    line.points.map((point) => [
                        place.get(String(point.x))!,
                        point.y,
                    ]),
                ),
            ]
                .map(([stop, y]) => ({ stop, y }))
                .sort((a, b) => a.stop - b.stop),
        );
    });
    const cell = (line: number, stop: number) =>
        paths()[line].find((point) => point.stop === stop);
    /** 数据表里的一行：各条线在这一处的值。同一处给了几个值就占几行 */
    const given = ({ key, label }: Stop): string[][] => {
        const values = series().map(({ points }) =>
            points
                .filter(({ x }) => String(x) === key)
                .map(({ y }) => num(y, digits())),
        );
        const rows = Math.max(...values.map((list) => list.length));
        return Array.from({ length: rows }, (_, i) => [
            label,
            ...values.map((list) => list[i] ?? "—"),
        ]);
    };

    // ------------------------------------------------ 线尾的名字

    const tails = createMemo(() => {
        const ends = paths().map((points) => points[points.length - 1]);
        const want = ends.map((end) => py(end.y));
        const at = [...want];
        // 停在半路的线，名字跟着它；都到了右边的一起让开
        const groups = new Map<number, number[]>();
        ends.forEach((end, i) => {
            const share = stops()[end.stop].at;
            const key = share > 0.7 ? 1 : share;
            groups.set(key, [...(groups.get(key) ?? []), i]);
        });
        for (const group of groups.values())
            spread(
                group.map((i) => want[i]),
                group.map((i) => tall(names().rows[i])),
                TOP - OVER,
                height() - BOTTOM + OVER,
            ).forEach((place, k) => (at[group[k]] = place));
        const moved = at.map((place, i) => Math.abs(place - want[i]) > NEAR);
        return {
            at,
            want,
            moved,
            off: moved.includes(true) ? NAME.led : NAME.off,
        };
    });

    const left = createMemo(
        () => Math.max(...tickText().map((text) => textWidth(text, 11))) + 10,
    );
    const inner = () =>
        Math.max(60, width() - left() - tails().off - names().wide - 2);
    const px = (share: number) => left() + share * inner();
    const xOf = (spot: Spot) => px(stops()[spot.stop].at);
    const endOf = (line: number) => xOf(paths()[line].at(-1)!);

    const draw = (points: Spot[]) =>
        points
            .map(
                (point, i) =>
                    `${i ? "L" : "M"}${xOf(point).toFixed(1)} ${py(point.y).toFixed(1)}`,
            )
            .join("");

    // ------------------------------------------------ 正在看哪一点

    /** 序号是「第几条线 × 横坐标的个数 + 第几个横坐标」 */
    const code = (line: number, stop: number) => line * stops().length + stop;
    const now = createMemo(() => {
        const at = focus.at();
        if (at < 0) return undefined;
        const line = Math.floor(at / stops().length);
        const spot = cell(line, at % stops().length);
        return spot && { ...spot, line };
    });
    /** 一个横坐标上各条线的取值，从高到低 */
    const standings = (stop: number) =>
        paths()
            .flatMap((points, line) => {
                const hit = points.find((point) => point.stop === stop);
                return hit ? [{ line, y: hit.y }] : [];
            })
            .sort((a, b) => b.y - a.y);

    /** 指针离一条线有多远；左右超出这条线时，按离线头或线尾算 */
    const away = (points: Spot[], x: number, y: number) => {
        const after = points.findIndex((point) => xOf(point) >= x);
        if (after <= 0) {
            const end = points.at(after)!;
            return Math.hypot(xOf(end) - x, py(end.y) - y);
        }
        const [a, b] = [points[after - 1], points[after]];
        const share = (x - xOf(a)) / (xOf(b) - xOf(a) || 1);
        return Math.abs(py(a.y) + share * (py(b.y) - py(a.y)) - y);
    };
    const aim = (e: PointerEvent) => {
        const box = plot.getBoundingClientRect();
        const [x, y] = [e.clientX - box.left, e.clientY - box.top];
        const line = nearest(
            paths().map((points) => away(points, x, y)),
            0,
        );
        const points = paths()[line];
        focus.hover(code(line, points[nearest(points.map(xOf), x)].stop));
    };
    /** 左右沿着一条线走，上下换到高一名、低一名的线 */
    const step = (key: string): number | undefined => {
        const here = now();
        const line =
            here?.line ??
            (lead() >= 0 ? lead() : standings(paths()[0][0].stop)[0].line);
        const points = paths()[line];
        const along = {
            ArrowRight: 1,
            ArrowLeft: -1,
            Home: -Infinity,
            End: Infinity,
        }[key];
        if (along !== undefined) {
            const from = here
                ? points.findIndex((point) => point.stop === here.stop)
                : along > 0
                  ? -1
                  : points.length;
            const at = Math.max(0, Math.min(points.length - 1, from + along));
            return code(line, points[at].stop);
        }
        const down = { ArrowDown: 1, ArrowUp: -1 }[key];
        if (!down) return undefined;
        if (!here) return code(line, points[0].stop);
        const rank = standings(here.stop);
        const next = rank[rank.findIndex((one) => one.line === line) + down];
        return code(next?.line ?? line, here.stop);
    };

    const better = () => betterOf(props.block.y_label);
    const unit = () => (/(%|％)/.test(props.block.y_label) ? "%" : "");
    const readout = (): Readout | undefined => {
        const here = now();
        if (!here) return undefined;
        // 和突出的那条比；指着的就是它时，和其余里最好的比
        const others = standings(here.stop).filter(
            ({ line }) => line !== here.line,
        );
        const rival =
            others.find(({ line }) => line === lead()) ??
            others.at(better() === "lower" ? -1 : 0);
        const diff = rival ? here.y - rival.y : 0;
        const by = gap(diff, unit(), s.points, digits());
        const name = rival ? series()[rival.line].name : "";
        return {
            value: num(here.y, digits()) + unit(),
            name: [
                series()[here.line].name,
                [stops()[here.stop].label, props.block.x_label]
                    .filter(Boolean)
                    .join(" "),
            ]
                .filter(Boolean)
                .join(" · "),
            note: !name
                ? undefined
                : diff > 0
                  ? s.more(name, by)
                  : diff < 0
                    ? s.less(name, by)
                    : s.same(name),
        };
    };
    const rest = () =>
        [
            props.block.y_label,
            better() && s[better() as "higher" | "lower"],
            y().min > 0 ? s.axisFrom(tickText()[0]) : "",
        ]
            .filter(Boolean)
            .join(" · ");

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
                rows: stops().flatMap(given),
            }}
            note={props.block.note}
            cite={props.block.cite}
            about="chart"
            onKey={(e) => focus.key(e, step)}
            onLeave={() => focus.hover(-1)}
            onBlur={focus.clear}
        >
            <div
                ref={(el) => (plot = el)}
                class="bk-canvas"
                classList={{ aimed: !!now() && series().length > 1 }}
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
                    <Show when={now()}>
                        {(spot) => (
                            <line
                                class="bk-rule"
                                x1={xOf(spot())}
                                x2={xOf(spot())}
                                y1={TOP - 6}
                                y2={height() - BOTTOM}
                            />
                        )}
                    </Show>
                    <g class="bk-reveal">
                        <For each={order()}>
                            {(i) => (
                                <g
                                    class="bk-line"
                                    classList={{
                                        lead: i === lead(),
                                        hued: colored(),
                                        on: now()?.line === i,
                                    }}
                                    style={hue(i)}
                                >
                                    <path d={draw(paths()[i])} />
                                    <Show when={paths()[i].length <= 12}>
                                        <For each={paths()[i]}>
                                            {(point) => (
                                                <circle
                                                    cx={xOf(point)}
                                                    cy={py(point.y)}
                                                    r={2.5}
                                                />
                                            )}
                                        </For>
                                    </Show>
                                    <Show when={tails().moved[i]}>
                                        <path
                                            class="bk-leader"
                                            d={`M${endOf(i) + 5} ${tails().want[i]}L${endOf(i) + NAME.led - 4} ${tails().at[i]}`}
                                        />
                                    </Show>
                                </g>
                            )}
                        </For>
                    </g>
                    <Show when={now()}>
                        {(spot) => (
                            <For each={standings(spot().stop)}>
                                {({ line, y }) => (
                                    <circle
                                        class="bk-line-spot"
                                        classList={{
                                            lead: line === lead(),
                                            hued: colored(),
                                            on: line === spot().line,
                                        }}
                                        style={hue(line)}
                                        cx={xOf(spot())}
                                        cy={py(y)}
                                        r={line === spot().line ? 5 : 3.5}
                                    />
                                )}
                            </For>
                        )}
                    </Show>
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
                                on: now()?.line === i(),
                            }}
                            style={{
                                ...hue(i()),
                                "--rows": names().rows[i()],
                                left: `${endOf(i()) + tails().off}px`,
                                top: `${tails().at[i()]}px`,
                                "max-width": `${names().wide + 2}px`,
                            }}
                            title={line.name}
                            // 指着名字就是在看这条线的末尾
                            onPointerMove={(e) => {
                                e.stopPropagation();
                                focus.hover(
                                    code(i(), paths()[i()].at(-1)!.stop),
                                );
                            }}
                        >
                            <Title text={line.name} />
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
