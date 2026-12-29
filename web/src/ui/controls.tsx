// 表单小件：开关、滑杆与空状态。均以原生控件为底，键盘与读屏行为不自造。

import { Show, type JSX } from "solid-js";
import Title from "./Title";

export function Switch(props: {
    label: string;
    note?: string;
    checked: boolean;
    disabled?: boolean;
    onChange(next: boolean): void;
}) {
    return (
        <label class="ui-switch">
            <span>
                {props.label}
                <Show when={props.note}>
                    <small>{props.note}</small>
                </Show>
            </span>
            <input
                type="checkbox"
                role="switch"
                checked={props.checked}
                disabled={props.disabled}
                onChange={(e) => props.onChange(e.currentTarget.checked)}
            />
        </label>
    );
}

export function Slider(props: {
    label: string;
    min: number;
    max: number;
    step: number;
    value: number;
    /** 显示在右侧的当前值，缺省为数字本身 */
    text?: string;
    onInput(next: number): void;
    /** 双击滑杆回到这个值 */
    initial?: number;
}) {
    const fill = () =>
        `${((props.value - props.min) / (props.max - props.min || 1)) * 100}%`;
    return (
        <label class="ui-slider">
            <span class="ui-slider-label">{props.label}</span>
            <input
                type="range"
                min={props.min}
                max={props.max}
                step={props.step}
                value={props.value}
                aria-valuetext={props.text}
                style={{ "--fill": fill() }}
                onInput={(e) => props.onInput(e.currentTarget.valueAsNumber)}
                onDblClick={() =>
                    props.initial !== undefined && props.onInput(props.initial)
                }
            />
            <output>{props.text ?? props.value}</output>
        </label>
    );
}

export function Empty(props: {
    title: string;
    text?: string;
    art?: JSX.Element;
    children?: JSX.Element;
}) {
    return (
        <div class="ui-empty">
            <Show when={props.art}>
                <div class="ui-empty-art" aria-hidden="true">
                    {props.art}
                </div>
            </Show>
            <h2>
                <Title text={props.title} />
            </h2>
            <Show when={props.text}>
                {(text) => (
                    <p>
                        <Title text={text()} />
                    </p>
                )}
            </Show>
            <Show when={props.children}>
                <div class="ui-empty-actions">{props.children}</div>
            </Show>
        </div>
    );
}
