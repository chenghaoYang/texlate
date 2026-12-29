// 热图：单色深浅，格内写数，空值画斜线。正负都有时以零为界分两色，越靠近零越灰。

import { createMemo, For, Show } from "solid-js";
import type { HeatmapBlock } from "../api/client";
import Chart, { type Readout } from "./Chart";
import { createFocus, createWidth, stepping } from "./focus";
import { decimals, num, withUnit } from "./numbers";
import { textWidth } from "./plot";
import { langOf } from "./prose";
import { s } from "./strings";

const GAP = 2;

export default function Heatmap(props: { block: HeatmapBlock }) {
    let plot!: HTMLDivElement;
    const width = createWidth(() => plot);
    const focus = createFocus();
    const columns = () => props.block.x_labels.length;
    const cells = createMemo(() =>
        props.block.values.flatMap((row) =>
            props.block.x_labels.map((_, i) => row[i] ?? null),
        ),
    );
    const numbers = createMemo(() =>
        cells().filter((value): value is number => value !== null),
    );
    const digits = createMemo(() => decimals(numbers()));
    const low = createMemo(() => Math.min(...numbers()));
    const high = createMemo(() => Math.max(...numbers()));
    const signed = () => low() < 0 && high() > 0;
    /** 深浅：单向时最小到最大，正负都有时按离零的远近 */
    const depth = (value: number) =>
        signed()
            ? Math.abs(value) / Math.max(-low(), high())
            : high() === low()
              ? 0.5
              : (value - low()) / (high() - low());
    /** 行名一列的宽度，含与格子之间的空 */
    const names = createMemo(() =>
        Math.min(
            Math.max(
                ...props.block.y_labels.map((label) => textWidth(label, 12)),
            ) + 12,
            Math.max(66, width() * 0.32),
        ),
    );
    const cell = () => Math.min(96, (width() - names()) / columns() - GAP);
    const written = createMemo(
        () =>
            cell() >=
            Math.max(
                0,
                ...numbers().map((value) =>
                    textWidth(num(value, digits()), 12),
                ),
            ) +
                6,
    );
    /** 列名两行也放不下，或有一个词比一格还宽时，斜着写 */
    const slanted = createMemo(() =>
        props.block.x_labels.some(
            (label) =>
                textWidth(label, 11) > cell() * 1.9 ||
                label
                    .split(/[\s-]+/)
                    .some(
                        (word) => langOf(word) && textWidth(word, 11) > cell(),
                    ),
        ),
    );
    const text = (value: number | null) =>
        value === null ? "—" : withUnit(num(value, digits()), props.block.unit);

    const readout = (): Readout | undefined => {
        const at = focus.at();
        if (at < 0 || at >= cells().length) return undefined;
        const value = cells()[at];
        return {
            value: value === null ? s.unknown : text(value),
            name: `${props.block.y_labels[Math.floor(at / columns())]} · ${props.block.x_labels[at % columns()]}`,
        };
    };

    return (
        <Chart
            kind="heatmap"
            icon="table"
            title={props.block.title}
            rest={
                !numbers().length ? (
                    s.empty
                ) : low() === high() ? (
                    text(low())
                ) : (
                    <span
                        class="bk-ramp"
                        classList={{ signed: signed() }}
                        role="img"
                        aria-label={s.range(text(low()), text(high()))}
                        style={{
                            "--zero": `${(-low() / (high() - low())) * 100}%`,
                            "--from": depth(low()),
                            "--to": depth(high()),
                        }}
                    >
                        {text(low())}
                        <i />
                        {text(high())}
                    </span>
                )
            }
            readout={readout()}
            data={{
                columns: ["", ...props.block.x_labels],
                rows: props.block.y_labels.map((label, y) => [
                    label,
                    ...props.block.x_labels.map((_, x) =>
                        text(props.block.values[y]?.[x] ?? null),
                    ),
                ]),
            }}
            note={props.block.note}
            cite={props.block.cite}
            about="chart"
            onKey={(e) => focus.key(e, stepping(cells().length, columns()))}
            onLeave={() => focus.hover(-1)}
            onBlur={focus.clear}
        >
            <div
                ref={(el) => (plot = el)}
                class="bk-heat"
                classList={{ slanted: slanted() }}
                style={{
                    "grid-template-columns": `${names()}px repeat(${columns()}, minmax(0, ${cell()}px))`,
                    "--slant": `${Math.min(120, Math.max(...props.block.x_labels.map((label) => textWidth(label, 11))) * 0.72 + 10)}px`,
                }}
            >
                <span />
                <For each={props.block.x_labels}>
                    {(label, x) => (
                        <span
                            class="bk-heat-x"
                            classList={{
                                on:
                                    focus.at() >= 0 &&
                                    focus.at() % columns() === x(),
                            }}
                        >
                            <i>{label}</i>
                        </span>
                    )}
                </For>
                <For each={props.block.y_labels}>
                    {(label, y) => (
                        <>
                            <span
                                class="bk-heat-y"
                                classList={{
                                    on:
                                        Math.floor(focus.at() / columns()) ===
                                        y(),
                                }}
                                title={label}
                            >
                                {label}
                            </span>
                            <For each={props.block.x_labels}>
                                {(_, x) => {
                                    const at = () => y() * columns() + x();
                                    const value = () => cells()[at()];
                                    return (
                                        <span
                                            class="bk-cell"
                                            classList={{
                                                none: value() === null,
                                                minus:
                                                    signed() &&
                                                    (value() ?? 0) < 0,
                                                on: focus.at() === at(),
                                            }}
                                            style={{
                                                "--depth":
                                                    value() === null
                                                        ? 0
                                                        : depth(value()!),
                                            }}
                                            onPointerEnter={() =>
                                                focus.hover(at())
                                            }
                                            onClick={() => focus.pin(at())}
                                        >
                                            <Show
                                                when={
                                                    written() &&
                                                    value() !== null
                                                }
                                            >
                                                {num(value()!, digits())}
                                            </Show>
                                        </span>
                                    );
                                }}
                            </For>
                        </>
                    )}
                </For>
            </div>
        </Chart>
    );
}
