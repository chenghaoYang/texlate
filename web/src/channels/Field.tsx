// Field —— 模型服务表单里的一行：左边是名字，右边是填的地方，下面可以有一句说明。

import { Show, type JSX } from "solid-js";
import { atMost, MAX_AT_ONCE } from "./draft";
import { s } from "./strings";

export function Field(props: {
    label: string;
    note?: JSX.Element;
    children: JSX.Element;
}) {
    return (
        <div class="prov-field">
            <span aria-hidden="true">{props.label}</span>
            <div>{props.children}</div>
            <Show when={props.note}>
                <small>{props.note}</small>
            </Show>
        </div>
    );
}

/** 同时请求数：空着就是不限 */
export function AtOnce(props: {
    label: string;
    value: number | null;
    onChange(value: number | null): void;
}) {
    return (
        <input
            class="prov-number"
            type="text"
            inputmode="numeric"
            aria-label={props.label}
            placeholder={s.unlimited}
            title={`1–${MAX_AT_ONCE}`}
            value={props.value ?? ""}
            onChange={(e) => {
                const value = atMost(e.currentTarget.value);
                e.currentTarget.value = String(value ?? "");
                props.onChange(value);
            }}
        />
    );
}
