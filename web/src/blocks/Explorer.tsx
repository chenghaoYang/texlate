// 可以拨动的小模型：拖滑杆或直接拖曲线上的点，结果当场重算。论文里的取值一直标在图上作对照。

import { createMemo, createSignal, For, Show } from "solid-js";
import type { ExplorerBlock } from "../api/client";
import Icon from "../components/Icon";
import Title from "../ui/Title";
import { Slider } from "../ui/controls";
import { contextMenu, type MenuEntry } from "../ui/menu";
import { copyImage, copyTable, type DataTable } from "./capture";
import CiteChip from "./Cite";
import Curve from "./Curve";
import { compile } from "./expr";
import { num, withUnit } from "./numbers";
import {
    nudged,
    shareOf,
    snap,
    tidy,
    valueAt,
    type Input,
    type Values,
} from "./params";
import { Rich } from "./Rich";
import { s } from "./strings";

const show = (input: Input, value: number) => withUnit(num(value), input.unit);

export default function Explorer(props: { block: ExplorerBlock }) {
    let root!: HTMLElement;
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
        setMoved((all) => ({ ...all, [input.id]: value }));
    const reset = () => setMoved({});

    const formulas = createMemo(() => {
        const names = inputs().map((input) => input.id);
        return new Map(
            outputs().map((output) => [output.id, compile(output.expr, names)]),
        );
    });
    const result = (id: string, env: Values) => formulas().get(id)?.(env);

    /** 曲线的横轴；只有一个参数时不用写明，参数多又没写明就不画曲线 */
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

    /** 有横轴时沿着它取九处，没有时只有现在这一组 */
    const table = (): DataTable => {
        const [input, now] = [across(), values()];
        const rows = input
            ? Array.from({ length: 9 }, (_, i) => ({
                  ...now,
                  [input.id]: snap(input, valueAt(input, i / 8)),
              }))
            : [now];
        return {
            columns: [...inputs(), ...outputs()].map((item) => item.label),
            rows: rows.map((env) => [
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

    const actions = (): MenuEntry[] => [
        { label: s.reset, icon: "undo", disabled: !changed(), run: reset },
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
    ];

    return (
        <figure
            ref={(el) => (root = el)}
            class="bk-explorer"
            onContextMenu={(e) => contextMenu(actions)(e)}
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
                        <Curve
                            input={input()}
                            label={up().label}
                            result={(env) => result(up().id, env)}
                            given={given()}
                            now={values()}
                            changed={changed()}
                            onMove={(value) => set(input(), value)}
                            onReset={reset}
                        />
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
                                onKeyDown={(e) => {
                                    const next = nudged(
                                        input,
                                        values()[input.id],
                                        e,
                                    );
                                    if (next === undefined) return;
                                    e.preventDefault();
                                    set(input, next);
                                }}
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
                                        set(
                                            input,
                                            snap(input, valueAt(input, share)),
                                        )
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
                    onClick={reset}
                >
                    <Icon name="undo" size={12} />
                    {s.reset}
                </button>
            </figcaption>
        </figure>
    );
}
