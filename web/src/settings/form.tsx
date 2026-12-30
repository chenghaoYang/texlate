// form —— 设置页的版面件：一组设置、一行一项、开关、单选、弹出菜单与步进器。
// 弹出菜单用原生 <select>：在 Mac 应用里点开就是系统菜单，键盘与读屏也不用自造。

import { createUniqueId, For, Show, type JSX } from "solid-js";
import Icon from "../components/Icon";
import { Switch } from "../ui/controls";
import { composing } from "../ui/keys";
import { settingName, type SettingId } from "./items";
import { s } from "./strings";

/** 一组设置。item 给出后，从命令面板来的人会看到整组亮一下 */
export function Group(props: {
    title: string;
    item?: SettingId;
    /** 标题同一行的靠右内容 */
    aside?: JSX.Element;
    /** 写在整组下面的说明 */
    note?: JSX.Element;
    children: JSX.Element;
}) {
    const id = createUniqueId();
    return (
        <section
            class="set-group"
            aria-labelledby={id}
            data-setting={props.item}
        >
            <header>
                <h2 id={id}>{props.title}</h2>
                {props.aside}
            </header>
            {props.children}
            <Show when={props.note}>
                <p class="set-note">{props.note}</p>
            </Show>
        </section>
    );
}

/** 左边是名字与说明，右边是控件 */
export function Row(props: {
    label: JSX.Element;
    note?: JSX.Element;
    item?: SettingId;
    /** 说明写的是要处理的问题 */
    alert?: boolean;
    children?: JSX.Element;
}) {
    return (
        <div class="set-row" data-setting={props.item}>
            <span>
                {props.label}
                <Show when={props.note}>
                    <small
                        classList={{ alert: props.alert }}
                        role={props.alert ? "status" : undefined}
                    >
                        {props.note}
                    </small>
                </Show>
            </span>
            {props.children}
        </div>
    );
}

/** 一行开关，名字取自这一项 */
export function Toggle(props: {
    item: SettingId;
    note?: string;
    checked: boolean;
    disabled?: boolean;
    onChange(on: boolean): void;
}) {
    return (
        <div class="set-row" data-setting={props.item}>
            <Switch
                label={settingName(props.item)}
                note={props.note}
                checked={props.checked}
                disabled={props.disabled}
                onChange={(on) => props.onChange(on)}
            />
        </div>
    );
}

/** 单选表里的一行：点名字就选中，状态写在名字下面，右边可以另有按钮 */
export function Option(props: {
    /** 同一张表里写同一个名字 */
    name: string;
    label: JSX.Element;
    /** 紧跟在名字下面的次要信息，如接口里用的原名 */
    sub?: JSX.Element;
    /** 会变的状态，变了读屏会念出来 */
    note?: JSX.Element;
    alert?: boolean;
    /** 不变的说明，写在状态下面 */
    detail?: string;
    checked: boolean;
    disabled?: boolean;
    onChoose(): void;
    children?: JSX.Element;
}) {
    return (
        <div class="set-row set-option">
            <label>
                <input
                    type="radio"
                    name={`set-${props.name}`}
                    checked={props.checked}
                    disabled={props.disabled}
                    onChange={() => props.onChoose()}
                />
                <span>
                    {props.label}
                    <Show when={props.sub}>
                        <small>{props.sub}</small>
                    </Show>
                    <Show when={props.note}>
                        <small classList={{ alert: props.alert }} role="status">
                            {props.note}
                        </small>
                    </Show>
                    <Show when={props.detail}>
                        <small>{props.detail}</small>
                    </Show>
                </span>
            </label>
            {props.children}
        </div>
    );
}

/** 标题右边的查找框；Esc 清空 */
export function Find(props: {
    label: string;
    value: string;
    onInput(value: string): void;
}) {
    return (
        <label class="set-find">
            <Icon name="search" size={13} />
            <input
                type="search"
                aria-label={props.label}
                placeholder={props.label}
                value={props.value}
                onInput={(e) => props.onInput(e.currentTarget.value)}
                onKeyDown={(e) => {
                    if (e.key !== "Escape" || composing(e) || !props.value)
                        return;
                    e.preventDefault();
                    props.onInput("");
                }}
            />
        </label>
    );
}

export function Pick<T extends string>(props: {
    label: string;
    value: T;
    choices: readonly { value: T; label: string }[];
    disabled?: boolean;
    onChange(value: T): void;
}) {
    return (
        <span class="set-pick">
            <select
                aria-label={props.label}
                disabled={props.disabled}
                onChange={(e) => props.onChange(e.currentTarget.value as T)}
            >
                <For each={props.choices}>
                    {(choice) => (
                        <option
                            value={choice.value}
                            selected={choice.value === props.value}
                        >
                            {choice.label}
                        </option>
                    )}
                </For>
            </select>
        </span>
    );
}

/** 小范围的整数：点加减、按上下键，或直接输入 */
export function Stepper(props: {
    label: string;
    value: number;
    min: number;
    max: number;
    disabled?: boolean;
    onChange(value: number): void;
}) {
    const go = (next: number) => {
        const value = Math.max(props.min, Math.min(props.max, next));
        if (value !== props.value) props.onChange(value);
        return value;
    };
    const step = (by: number, icon: "minus" | "plus", label: string) => (
        <button
            type="button"
            tabindex="-1"
            aria-label={label}
            disabled={
                props.disabled ||
                (by < 0 ? props.value <= props.min : props.value >= props.max)
            }
            onClick={() => go(props.value + by)}
        >
            <Icon name={icon} size={12} weight="bold" />
        </button>
    );
    return (
        <span class="set-stepper">
            {step(-1, "minus", s.less)}
            <input
                type="text"
                inputmode="numeric"
                role="spinbutton"
                aria-label={props.label}
                aria-valuemin={props.min}
                aria-valuemax={props.max}
                aria-valuenow={props.value}
                value={props.value}
                disabled={props.disabled}
                onChange={(e) => {
                    const typed = Number.parseInt(e.currentTarget.value, 10);
                    const kept = Number.isNaN(typed) ? props.value : go(typed);
                    e.currentTarget.value = String(kept);
                }}
                onKeyDown={(e) => {
                    const by =
                        e.key === "ArrowUp"
                            ? 1
                            : e.key === "ArrowDown"
                              ? -1
                              : 0;
                    if (!by) return;
                    e.preventDefault();
                    go(props.value + by);
                }}
            />
            {step(1, "plus", s.more)}
        </span>
    );
}
