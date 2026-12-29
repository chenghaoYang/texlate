// 散点图：两个量的取舍。能判断方向时画出边界，点开就是那篇论文。

import { createMemo, For, Show } from "solid-js";
import type { ScatterBlock } from "../api/client";
import { openPaper } from "../explore/papers";
import Chart, { type Readout } from "./Chart";
import { sourcing } from "./Cite";
import { paperOf, useBlocks } from "./context";
import { createFocus, createWidth } from "./focus";
import {
    betterOf,
    decimals,
    linear,
    log,
    num,
    short,
    type Better,
} from "./numbers";
import { along, placeLabels, textWidth, type Area } from "./plot";
import { s } from "./strings";
import { thin } from "./Lines";

const TOP = 12;
const BOTTOM = 26;
const REACH = 28;

/** 没有被任何一点在两个方向上同时超过的点，按横坐标排好 */
export function frontier(
    points: readonly { x: number; y: number }[],
    across: Better,
    up: Better,
): number[] {
    if (!across || !up) return [];
    const sx = across === "higher" ? 1 : -1;
    const sy = up === "higher" ? 1 : -1;
    return points
        .map((_, i) => i)
        .filter(
            (i) =>
                !points.some(
                    (other, j) =>
                        j !== i &&
                        (other.x - points[i].x) * sx >= 0 &&
                        (other.y - points[i].y) * sy >= 0 &&
                        (other.x !== points[i].x || other.y !== points[i].y),
                ),
        )
        .sort((a, b) => points[a].x - points[b].x);
}

export default function Scatter(props: { block: ScatterBlock }) {
    let plot!: HTMLDivElement;
    const blocks = useBlocks();
    const width = createWidth(() => plot);
    const focus = createFocus();
    const points = () => props.block.points;
    const height = () =>
        Math.round(Math.max(210, Math.min(360, width() * 0.5)));

    const x = createMemo(() => {
        const values = points().map((point) => point.x);
        return props.block.x_scale === "log" && Math.min(...values) > 0
            ? log(values, 0.08)
            : linear(values, { count: 5 });
    });
    const y = createMemo(() => linear(points().map((point) => point.y)));
    const across = () => betterOf(props.block.x_label);
    const up = () => betterOf(props.block.y_label);
    const edge = createMemo(() => frontier(points(), across(), up()));

    const ticksY = createMemo(() => {
        const places = decimals(y().ticks);
        return y().ticks.map((tick) => ({
            tick,
            label: short(tick, places),
        }));
    });
    const left = createMemo(
        () =>
            Math.max(...ticksY().map((tick) => textWidth(tick.label, 11))) + 12,
    );
    const inner = () => Math.max(80, width() - left() - 14);
    const px = (value: number) => left() + x().at(value) * inner();
    const py = (value: number) =>
        TOP + (1 - y().at(value)) * (height() - TOP - BOTTOM);
    const radius = createMemo(() => {
        const sizes = points().map((point) => Math.max(point.size, 0) || 1);
        const middle = [...sizes].sort((a, b) => a - b)[
            Math.floor(sizes.length / 2)
        ];
        return sizes.map((size) =>
            Math.max(4, Math.min(16, 5.5 * Math.sqrt(size / middle))),
        );
    });
    const spots = createMemo(() =>
        points().map((point, i) => ({
            x: px(point.x),
            y: py(point.y),
            r: radius()[i],
            width: Math.min(textWidth(point.label, 12), 160),
        })),
    );
    /** 「更好」写在图内朝向更好的那个角上 */
    const corner = createMemo((): Area | undefined => {
        if (!across() || !up()) return undefined;
        const wide = textWidth(`${s.better} ↖`, 11) + 4;
        const x0 = across() === "lower" ? left() + 6 : width() - wide - 6;
        const y0 = up() === "higher" ? TOP + 5 : height() - BOTTOM - 21;
        return { left: x0, right: x0 + wide, top: y0, bottom: y0 + 16 };
    });
    // 先给要突出的和边界上的点找位置，挤不下的名字留到指到时再看
    const labels = createMemo(() => {
        const [best, all] = [edge(), spots()];
        const ranks = points().map((point, i) =>
            point.highlight ? 0 : best.includes(i) ? 1 : 2,
        );
        const order = [...ranks.keys()].sort((a, b) => ranks[a] - ranks[b]);
        const bounds = {
            left: left(),
            right: width(),
            top: 0,
            bottom: height() - BOTTOM,
        };
        return placeLabels(all, order, bounds, [
            ...along(best.map((i) => all[i])),
            ...(corner() ? [corner()!] : []),
        ]);
    });

    const sources = createMemo(() =>
        sourcing(points().map((point) => point.cite)),
    );
    const xDigits = createMemo(() =>
        decimals(points().map((point) => point.x)),
    );
    const yDigits = createMemo(() =>
        decimals(points().map((point) => point.y)),
    );
    const readout = (): Readout | undefined => {
        const point = points()[focus.at()];
        if (!point) return undefined;
        return {
            value: point.label,
            name: `${props.block.y_label} ${num(point.y, yDigits())} · ${props.block.x_label} ${num(point.x, xDigits())}`,
            note: edge().includes(focus.at()) ? s.onFrontier : undefined,
            cite: point.cite,
        };
    };
    const order = createMemo(() => {
        const at = points().map((point) => point.x);
        return [...at.keys()].sort((a, b) => at[a] - at[b]);
    });
    const aim = (e: PointerEvent) => {
        const box = plot.getBoundingClientRect();
        const [mx, my] = [e.clientX - box.left, e.clientY - box.top];
        let best = -1;
        let near = REACH;
        spots().forEach((spot, i) => {
            const away = Math.hypot(spot.x - mx, spot.y - my) - spot.r;
            if (away < near) [best, near] = [i, away];
        });
        focus.hover(best);
    };
    const paper = (i: number) => {
        const key = points()[i]?.paper;
        return key ? paperOf(blocks(), key) : undefined;
    };
    const open = (i: number, from?: Element) => {
        const card = paper(i);
        if (card) openPaper(card, from);
        else if (i >= 0) focus.pin(i);
        return !!card;
    };

    return (
        <Chart
            kind="scatter"
            icon="scatter"
            title={props.block.title}
            rest={edge().length > 1 ? s.frontier : ""}
            readout={readout()}
            data={{
                columns: [s.name, props.block.x_label, props.block.y_label],
                rows: points().map((point) => [
                    point.label,
                    num(point.x, xDigits()),
                    num(point.y, yDigits()),
                ]),
            }}
            note={props.block.note}
            cite={sources().common}
            about="number"
            onKey={(e) => {
                if (e.key === "Enter" && focus.at() >= 0) {
                    e.preventDefault();
                    open(focus.at(), plot);
                    return;
                }
                // 键盘按横坐标从左到右走
                const at = order().indexOf(focus.at());
                walkOrder(e, focus, order(), at);
            }}
            onLeave={() => focus.hover(-1)}
            onBlur={focus.clear}
        >
            <p class="bk-axis top">{props.block.y_label}</p>
            <div
                ref={(el) => (plot = el)}
                class="bk-canvas"
                classList={{ aimed: focus.at() >= 0 }}
                style={{ height: `${height()}px` }}
                onPointerMove={aim}
                // 打开了论文就不再当作指着这一点来问
                onClick={(e) =>
                    open(focus.at(), e.currentTarget) && e.stopPropagation()
                }
            >
                <svg width={width()} height={height()} aria-hidden="true">
                    <For each={ticksY()}>
                        {({ tick }) => (
                            <line
                                class="bk-grid"
                                x1={left()}
                                x2={width()}
                                y1={Math.round(py(tick)) + 0.5}
                                y2={Math.round(py(tick)) + 0.5}
                            />
                        )}
                    </For>
                    <Show when={edge().length > 1}>
                        <polyline
                            class="bk-frontier"
                            points={edge()
                                .map((i) => `${spots()[i].x},${spots()[i].y}`)
                                .join(" ")}
                        />
                    </Show>
                    <Show when={spots()[focus.at()]}>
                        {(spot) => (
                            <path
                                class="bk-rule"
                                d={`M${left()} ${spot().y}H${spot().x}V${height() - BOTTOM}`}
                            />
                        )}
                    </Show>
                    <g class="bk-reveal">
                        <For each={points()}>
                            {(point, i) => (
                                <circle
                                    class="bk-dot"
                                    classList={{
                                        lead: point.highlight,
                                        edge: edge().includes(i()),
                                        on: focus.at() === i(),
                                    }}
                                    cx={spots()[i()].x}
                                    cy={spots()[i()].y}
                                    r={spots()[i()].r}
                                />
                            )}
                        </For>
                    </g>
                </svg>
                <For each={ticksY()}>
                    {({ tick, label }) => (
                        <span
                            class="bk-tick y"
                            style={{
                                top: `${py(tick)}px`,
                                width: `${left() - 12}px`,
                            }}
                        >
                            {label}
                        </span>
                    )}
                </For>
                <For
                    each={thin(
                        x().ticks.map((tick) => ({
                            label: short(tick),
                            at: x().at(tick),
                        })),
                        inner(),
                    )}
                >
                    {(tick) => (
                        <span
                            class="bk-tick x"
                            style={{ left: `${left() + tick.at * inner()}px` }}
                        >
                            {tick.label}
                        </span>
                    )}
                </For>
                <For each={points()}>
                    {(point, i) => (
                        <Show when={labels()[i()]}>
                            {(at) => (
                                <span
                                    class="bk-spot"
                                    data-side={at().side}
                                    classList={{
                                        lead: point.highlight,
                                        on: focus.at() === i(),
                                    }}
                                    style={{
                                        left: `${at().x}px`,
                                        top: `${at().y}px`,
                                    }}
                                >
                                    {point.label}
                                </span>
                            )}
                        </Show>
                    )}
                </For>
                <Show when={corner()}>
                    {(at) => (
                        <span
                            class="bk-better"
                            style={{
                                left: `${at().left}px`,
                                top: `${at().top}px`,
                            }}
                        >
                            {up() === "higher"
                                ? across() === "higher"
                                    ? "↗"
                                    : "↖"
                                : across() === "higher"
                                  ? "↘"
                                  : "↙"}{" "}
                            {s.better}
                        </span>
                    )}
                </Show>
            </div>
            <p class="bk-axis" style={{ "padding-left": `${left()}px` }}>
                {props.block.x_label}
                {props.block.x_scale === "log" ? ` · ${s.logAxis}` : ""}
            </p>
        </Chart>
    );
}

function walkOrder(
    e: KeyboardEvent,
    focus: ReturnType<typeof createFocus>,
    order: number[],
    at: number,
): void {
    if (e.key === "Escape") {
        focus.key(e, order.length);
        return;
    }
    const step = {
        ArrowRight: 1,
        ArrowDown: 1,
        ArrowLeft: -1,
        ArrowUp: -1,
    }[e.key];
    if (!step || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    const next = at < 0 ? (step > 0 ? 0 : order.length - 1) : at + step;
    if (next < 0 || next >= order.length) return;
    focus.hover(-1);
    if (order[next] !== focus.at()) focus.pin(order[next]);
}
