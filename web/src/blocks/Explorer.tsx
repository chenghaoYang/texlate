// 可以拨动的小模型：拖滑杆或直接拖曲线上的点，结果当场重算。论文里的取值一直标在图上作对照。

import { createMemo, createSignal, For, Show } from "solid-js";
import type { ExplorerBlock } from "../api/client";
import Icon from "../components/Icon";
import Title from "../ui/Title";
import { Slider } from "../ui/controls";
import { contextMenu } from "../ui/menu";
import { copyImage, copyTable } from "./capture";
import CiteChip from "./Cite";
import { createWidth } from "./focus";
import { compile } from "./expr";
import { decimals, linear, log, num, short, withUnit } from "./numbers";
import { textWidth } from "./plot";
import { Rich } from "./Rich";
import { s } from "./strings";
import { thin } from "./Lines";

type Input = ExplorerBlock["inputs"][number];
type Values = Record<string, number>;

const SAMPLES = 140;
const TOP = 14;
const BOTTOM = 26;

const logarithmic = (input: Input) => input.scale === "log" && input.min > 0;

/** 数值在滑杆上的位置，0 到 1 */
export const shareOf = (input: Input, value: number): number =>
    logarithmic(input)
        ? Math.log(value / input.min) / Math.log(input.max / input.min)
        : (value - input.min) / (input.max - input.min);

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

export const valueAt = (input: Input, share: number): number =>
    logarithmic(input)
        ? input.min * (input.max / input.min) ** share
        : input.min + share * (input.max - input.min);

/** 三到四位有效数字，够比较又不显得假精确 */
const tidy = (value: number) =>
    num(Number(value.toPrecision(Math.abs(value) >= 1000 ? 4 : 3)));

export default function Explorer(props: { block: ExplorerBlock }) {
    let root!: HTMLElement;
    let plot!: HTMLDivElement;
    const width = createWidth(() => plot, 480);
    const inputs = () => props.block.inputs;
    const outputs = () => props.block.outputs;
    const given = createMemo<Values>(() =>
        Object.fromEntries(inputs().map((input) => [input.id, input.value])),
    );
    const [moved, setMoved] = createSignal<Values>({});
    const values = createMemo<Values>(() => ({ ...given(), ...moved() }));
    const changed = () =>
        inputs().some((input) => values()[input.id] !== input.value);
    const set = (input: Input, value: number) =>
        setMoved((all) => ({ ...all, [input.id]: snap(input, value) }));

    const formulas = createMemo(() => {
        const names = inputs().map((input) => input.id);
        return new Map(
            outputs().map((output) => [output.id, compile(output.expr, names)]),
        );
    });
    const result = (id: string, env: Values) => formulas().get(id)?.(env);

    // 曲线：横轴是哪个参数、纵轴是哪个结果；只有一个参数时不用写明
    const across = createMemo(
        () =>
            inputs().find((input) => input.id === props.block.x) ??
            (inputs().length === 1 ? inputs()[0] : undefined),
    );
    const up = createMemo(
        () =>
            outputs().find((output) => output.id === props.block.y) ??
            outputs()[0],
    );
    const curve = (env: Values): (number | undefined)[] => {
        const input = across();
        if (!input) return [];
        return Array.from({ length: SAMPLES + 1 }, (_, i) =>
            result(up().id, {
                ...env,
                [input.id]: valueAt(input, i / SAMPLES),
            }),
        );
    };
    const paper = createMemo(() => curve(given()));
    const current = createMemo(() => (changed() ? curve(values()) : paper()));
    const height = () =>
        Math.round(Math.max(180, Math.min(280, width() * 0.5)));
    // 坐标同时容下论文的曲线和现在的曲线，变化才有参照
    const y = createMemo(() =>
        linear(
            [...paper(), ...current()].filter(
                (value): value is number => value !== undefined,
            ),
        ),
    );
    const ticks = createMemo(() => {
        const places = decimals(y().ticks);
        return y().ticks.map((tick) => ({ tick, label: short(tick, places) }));
    });
    const left = createMemo(
        () =>
            Math.max(...ticks().map((tick) => textWidth(tick.label, 11))) + 10,
    );
    const inner = () => Math.max(60, width() - left() - 12);
    const px = (share: number) => left() + share * inner();
    const py = (value: number) =>
        TOP + (1 - y().at(value)) * (height() - TOP - BOTTOM);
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
    const xTicks = createMemo(() => {
        const input = across();
        if (!input) return [];
        const scale = logarithmic(input)
            ? log([input.min, input.max])
            : linear([input.min, input.max]);
        return thin(
            scale.ticks
                .filter((tick) => tick >= input.min && tick <= input.max)
                .map((tick) => ({
                    label: short(tick),
                    at: shareOf(input, tick),
                })),
            inner(),
        );
    });
    const spot = (env: Values) => {
        const input = across();
        const value = input && result(up().id, env);
        return input && value !== undefined
            ? { x: px(shareOf(input, env[input.id])), y: py(value) }
            : undefined;
    };

    const drag = (e: PointerEvent) => {
        const input = across();
        if (!input) return;
        const box = plot.getBoundingClientRect();
        const share = (e.clientX - box.left - left()) / inner();
        set(input, valueAt(input, Math.max(0, Math.min(1, share))));
    };
    /** 对数滑杆的一格太小，键盘每次至少走一个步长，约一成 */
    const nudge = (input: Input, e: KeyboardEvent) => {
        const way = {
            ArrowRight: 1,
            ArrowUp: 1,
            ArrowLeft: -1,
            ArrowDown: -1,
        }[e.key];
        if (!way || e.metaKey || e.ctrlKey || e.altKey) return;
        e.preventDefault();
        const now = values()[input.id];
        const stride = logarithmic(input)
            ? Math.max(input.step, now * 0.1)
            : input.step;
        set(input, now + way * stride);
    };
    const show = (input: Input, value: number) =>
        withUnit(num(value), input.unit);
    const table = () => {
        const input = across();
        return {
            columns: [
                ...inputs().map((item) => item.label),
                ...outputs().map((item) => item.label),
            ],
            rows: (input
                ? Array.from({ length: 9 }, (_, i) => ({
                      ...values(),
                      [input.id]: snap(input, valueAt(input, i / 8)),
                  }))
                : [values()]
            ).map((env) => [
                ...inputs().map((item) => show(item, env[item.id])),
                ...outputs().map((item) => {
                    const value = result(item.id, env);
                    return value === undefined
                        ? "—"
                        : withUnit(tidy(value), item.unit);
                }),
            ]),
        };
    };

    return (
        <figure
            ref={(el) => (root = el)}
            class="bk-explorer"
            onContextMenu={contextMenu(() => [
                {
                    label: s.reset,
                    icon: "undo",
                    disabled: !changed(),
                    run: () => setMoved({}),
                },
                "-",
                {
                    label: s.copyImage,
                    icon: "image",
                    run: () => void copyImage(root),
                },
                {
                    label: s.copyData,
                    icon: "copy",
                    run: () => void copyTable(table()),
                },
            ])}
        >
            <h3 class="ui-headline">
                <Title text={props.block.title} />
            </h3>
            <Rich class="bk-explorer-text" text={props.block.text} />
            <div class="bk-lab" classList={{ curved: !!across() }}>
                <dl class="bk-results" aria-live="polite">
                    <For each={outputs()}>
                        {(output) => {
                            const now = () => result(output.id, values());
                            const was = () => result(output.id, given());
                            return (
                                <div
                                    classList={{
                                        lead:
                                            !!across() && output.id === up().id,
                                    }}
                                >
                                    <dt>{output.label}</dt>
                                    <dd>
                                        <Show
                                            when={now() !== undefined}
                                            fallback={
                                                <span class="bk-absent">
                                                    {s.outOfRange}
                                                </span>
                                            }
                                        >
                                            {tidy(now()!)}
                                            <Show when={output.unit}>
                                                <small>{output.unit}</small>
                                            </Show>
                                        </Show>
                                    </dd>
                                    <p>
                                        <Show
                                            when={
                                                changed() && was() !== undefined
                                            }
                                        >
                                            {s.given}{" "}
                                            {withUnit(
                                                tidy(was()!),
                                                output.unit,
                                            )}
                                        </Show>
                                    </p>
                                </div>
                            );
                        }}
                    </For>
                </dl>
                <Show when={across()}>
                    {(input) => (
                        <div class="bk-curve">
                            <p class="bk-axis top">{up().label}</p>
                            <div
                                ref={(el) => (plot = el)}
                                class="bk-canvas grab"
                                style={{ height: `${height()}px` }}
                                role="slider"
                                tabindex="0"
                                aria-label={input().label}
                                aria-valuemin={input().min}
                                aria-valuemax={input().max}
                                aria-valuenow={values()[input().id]}
                                aria-valuetext={show(
                                    input(),
                                    values()[input().id],
                                )}
                                onKeyDown={(e) => nudge(input(), e)}
                                onPointerDown={(e) => {
                                    if (e.button) return;
                                    plot.setPointerCapture?.(e.pointerId);
                                    drag(e);
                                }}
                                onPointerMove={(e) => {
                                    if (e.buttons & 1) drag(e);
                                }}
                                onDblClick={() => setMoved({})}
                            >
                                <svg
                                    width={width()}
                                    height={height()}
                                    aria-hidden="true"
                                >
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
                                    <Show when={changed()}>
                                        <path
                                            class="bk-was"
                                            d={path(paper())}
                                        />
                                    </Show>
                                    <path class="bk-now" d={path(current())} />
                                    <Show when={spot(given())}>
                                        {(at) => (
                                            <circle
                                                class="bk-given"
                                                cx={at().x}
                                                cy={at().y}
                                                r={5}
                                            />
                                        )}
                                    </Show>
                                    <Show when={spot(values())}>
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
                                <For each={xTicks()}>
                                    {(tick) => (
                                        <span
                                            class="bk-tick x"
                                            style={{
                                                left: `${px(tick.at)}px`,
                                            }}
                                        >
                                            {tick.label}
                                        </span>
                                    )}
                                </For>
                            </div>
                            <p
                                class="bk-axis"
                                style={{ "padding-left": `${left()}px` }}
                            >
                                {input().label}
                                {logarithmic(input()) ? ` · ${s.logAxis}` : ""}
                            </p>
                        </div>
                    )}
                </Show>
                <div class="bk-knobs">
                    <For each={inputs()}>
                        {(input) => (
                            <div
                                class="bk-knob"
                                style={{
                                    "--given": shareOf(input, input.value),
                                }}
                                onKeyDown={(e) => nudge(input, e)}
                            >
                                <Slider
                                    label={input.label}
                                    min={0}
                                    max={1}
                                    step={0.0005}
                                    value={shareOf(input, values()[input.id])}
                                    text={show(input, values()[input.id])}
                                    initial={shareOf(input, input.value)}
                                    onInput={(share) =>
                                        set(input, valueAt(input, share))
                                    }
                                />
                                <i title={s.given} />
                            </div>
                        )}
                    </For>
                </div>
            </div>
            <figcaption class="bk-note bk-lab-foot">
                <span>
                    {s.derived}
                    <Show when={props.block.cite}>
                        {(cite) => <CiteChip cite={cite()} />}
                    </Show>
                </span>
                <button
                    type="button"
                    class="ui-link bk-reset"
                    data-no-copy
                    classList={{ shown: changed() }}
                    disabled={!changed()}
                    onClick={() => setMoved({})}
                >
                    <Icon name="undo" size={12} />
                    {s.reset}
                </button>
            </figcaption>
        </figure>
    );
}
