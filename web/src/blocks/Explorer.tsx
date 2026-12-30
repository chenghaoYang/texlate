// 可以拨动的小模型：拖滑杆或直接拖曲线上的点，结果当场重算。论文里的取值一直标在图上作对照。

import { createMemo, createSignal, For, Show } from "solid-js";
import type { ExplorerBlock } from "../api/client";
import Icon from "../components/Icon";
import { Slider } from "../ui/controls";
import { contextMenu, type MenuEntry } from "../ui/menu";
import { copyImage, copyTable } from "./capture";
import Curve from "./Curve";
import Heading from "./Heading";
import { withAxisUnit, withUnit } from "./numbers";
import {
    acrossOf,
    explained,
    givenOf,
    modelOf,
    nudged,
    shareOf,
    show,
    snap,
    tidy,
    valueAt,
    type Input,
    type Values,
} from "./params";
import { Inline, Rich } from "./Rich";
import { s } from "./strings";
import { explorerTable } from "./tables";

export default function Explorer(props: { block: ExplorerBlock }) {
    let root!: HTMLElement;
    const inputs = () => props.block.inputs;
    const outputs = () => props.block.outputs;
    const given = createMemo(() => givenOf(props.block));
    const [moved, setMoved] = createSignal<Values>({});
    const values = createMemo<Values>(() => ({ ...given(), ...moved() }));
    const changed = () =>
        inputs().some((input) => values()[input.id] !== input.value);
    const set = (input: Input, value: number) =>
        setMoved((all) => ({ ...all, [input.id]: value }));
    const reset = () => setMoved({});

    const model = createMemo(() => modelOf(props.block));
    const result = (id: string, env: Values) => model()(id, env);
    const across = createMemo(() => acrossOf(props.block));
    const up = createMemo(
        () =>
            outputs().find((output) => output.id === props.block.y) ??
            outputs()[0],
    );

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
            run: () => void copyTable(explorerTable(props.block, values())),
        },
    ];

    return (
        <figure
            ref={(el) => (root = el)}
            class="bk-explorer"
            onContextMenu={(e) => contextMenu(actions)(e)}
        >
            <Heading text={props.block.title} />
            <Rich class="bk-explorer-text" text={explained(props.block)} />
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
                            label={withAxisUnit(up().label, up().unit)}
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
                    <Inline text={s.derived} cite={props.block.cite} />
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
