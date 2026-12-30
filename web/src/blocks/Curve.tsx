// 小模型的曲线：横轴是一个参数，纵轴是一个结果。拖曲线上的点就是在拨那个参数，
// 论文取值下的曲线留作虚线，变化才有参照。

import { createMemo, For, Show } from "solid-js";
import { thin } from "./axis";
import { createHeight, createWidth } from "./focus";
import {
    linear,
    log,
    num,
    tickLabels,
    withAxisUnit,
    withUnit,
} from "./numbers";
import {
    logarithmic,
    nudged,
    shareOf,
    snap,
    valueAt,
    type Input,
    type Values,
} from "./params";
import { textWidth } from "./plot";
import { s } from "./strings";

const SAMPLES = 140;
const TOP = 14;
const BOTTOM = 26;

export default function Curve(props: {
    input: Input;
    /** 纵轴的名字 */
    label: string;
    /** 一组取值算出的结果；算不出来时为空 */
    result(values: Values): number | undefined;
    given: Values;
    now: Values;
    changed: boolean;
    onMove(value: number): void;
    onReset(): void;
}) {
    let plot!: HTMLDivElement;
    const width = createWidth(() => plot, 480);
    /** 至少这么高；旁边的结果和滑杆更高时，由样式拉到一样高 */
    const least = () => Math.round(Math.max(180, Math.min(280, width() * 0.5)));
    const stretched = createHeight(() => plot);
    const height = () => Math.max(least(), stretched());
    const sweep = (values: Values): (number | undefined)[] => {
        const { input, result } = props;
        return Array.from({ length: SAMPLES + 1 }, (_, i) =>
            result({ ...values, [input.id]: valueAt(input, i / SAMPLES) }),
        );
    };
    const paper = createMemo(() => sweep(props.given));
    const current = createMemo(() =>
        props.changed ? sweep(props.now) : paper(),
    );
    // 坐标同时容下论文的曲线和现在的曲线
    const y = createMemo(() =>
        linear(
            [...paper(), ...current()].filter(
                (value): value is number => value !== undefined,
            ),
        ),
    );
    const ticks = createMemo(() => {
        const labels = tickLabels(y().ticks);
        return y().ticks.map((tick, i) => ({ tick, label: labels[i] }));
    });
    const left = createMemo(
        () =>
            Math.max(...ticks().map((tick) => textWidth(tick.label, 11))) + 10,
    );
    const inner = () => Math.max(60, width() - left() - 12);
    const px = (share: number) => left() + share * inner();
    const py = (value: number) =>
        TOP + (1 - y().at(value)) * (height() - TOP - BOTTOM);
    /** 算不出来的一段断开，不硬连 */
    const path = (line: (number | undefined)[]) => {
        let pen = "M";
        return line
            .map((value, i) => {
                if (value === undefined) {
                    pen = "M";
                    return "";
                }
                const step = `${pen}${px(i / SAMPLES).toFixed(1)} ${py(value).toFixed(1)}`;
                pen = "L";
                return step;
            })
            .join("");
    };
    const marks = createMemo(() => {
        const { min, max } = props.input;
        const scale = logarithmic(props.input)
            ? log([min, max])
            : linear([min, max]);
        const ticks = scale.ticks.filter((tick) => tick >= min && tick <= max);
        const labels = tickLabels(ticks);
        return thin(
            ticks.map((tick, i) => ({
                label: labels[i],
                at: shareOf(props.input, tick),
            })),
            inner(),
        );
    });
    const spot = (values: Values) => {
        const value = props.result(values);
        return value === undefined
            ? undefined
            : {
                  x: px(shareOf(props.input, values[props.input.id])),
                  y: py(value),
              };
    };
    const here = () => props.now[props.input.id];
    const drag = (e: PointerEvent) => {
        const box = plot.getBoundingClientRect();
        const share = (e.clientX - box.left - left()) / inner();
        props.onMove(
            snap(
                props.input,
                valueAt(props.input, Math.max(0, Math.min(1, share))),
            ),
        );
    };

    return (
        <div class="bk-curve">
            <p class="bk-axis top">{props.label}</p>
            <div
                ref={(el) => (plot = el)}
                class="bk-canvas grab"
                style={{
                    "min-height": `${least()}px`,
                    "max-height": `${Math.max(least(), width())}px`,
                }}
                role="slider"
                tabindex="0"
                aria-label={props.input.label}
                aria-valuemin={props.input.min}
                aria-valuemax={props.input.max}
                aria-valuenow={here()}
                aria-valuetext={withUnit(num(here()), props.input.unit)}
                onKeyDown={(e) => {
                    const next = nudged(props.input, here(), e);
                    if (next === undefined) return;
                    e.preventDefault();
                    props.onMove(next);
                }}
                onPointerDown={(e) => {
                    if (e.button) return;
                    plot.setPointerCapture?.(e.pointerId);
                    drag(e);
                }}
                onPointerMove={(e) => {
                    if (e.buttons & 1) drag(e);
                }}
                onDblClick={() => props.onReset()}
            >
                <svg width={width()} height={height()} aria-hidden="true">
                    <For each={ticks()}>
                        {({ tick }) => (
                            <line
                                class="bk-grid"
                                x1={left()}
                                x2={left() + inner()}
                                y1={Math.round(py(tick)) + 0.5}
                                y2={Math.round(py(tick)) + 0.5}
                            />
                        )}
                    </For>
                    <Show when={props.changed}>
                        <path class="bk-was" d={path(paper())} />
                    </Show>
                    <path class="bk-now" d={path(current())} />
                    <Show when={spot(props.given)}>
                        {(at) => (
                            <circle
                                class="bk-given"
                                cx={at().x}
                                cy={at().y}
                                r={5}
                            />
                        )}
                    </Show>
                    <Show when={spot(props.now)}>
                        {(at) => (
                            <>
                                <line
                                    class="bk-rule"
                                    x1={at().x}
                                    x2={at().x}
                                    y1={at().y}
                                    y2={height() - BOTTOM}
                                />
                                <circle
                                    class="bk-hand"
                                    cx={at().x}
                                    cy={at().y}
                                    r={8}
                                />
                            </>
                        )}
                    </Show>
                </svg>
                <For each={ticks()}>
                    {({ tick, label }) => (
                        <span
                            class="bk-tick y"
                            style={{
                                top: `${py(tick)}px`,
                                width: `${left() - 10}px`,
                            }}
                        >
                            {label}
                        </span>
                    )}
                </For>
                <For each={marks()}>
                    {(tick) => (
                        <span
                            class="bk-tick x"
                            style={{ left: `${px(tick.at)}px` }}
                        >
                            {tick.label}
                        </span>
                    )}
                </For>
            </div>
            <p class="bk-axis" style={{ "padding-left": `${left()}px` }}>
                {withAxisUnit(props.input.label, props.input.unit)}
                {logarithmic(props.input) ? ` · ${s.logAxis}` : ""}
            </p>
        </div>
    );
}
