// Tiles —— 一排小样里选一个，如外观、配色与纸色。小样画什么由调用方决定，这里管大小、
// 名字和选中的一圈。底下是原生单选框，方向键与读屏不自造。

import { For, type JSX } from "solid-js";
import "../styles/tiles.css";

export default function Tiles<T extends string>(props: {
    name: string;
    label: string;
    choices: readonly T[];
    preference: { get(): T; set(value: T): void };
    caption(id: T): string;
    children(id: T): JSX.Element;
}) {
    return (
        <div
            class={`tiles tiles-${props.name}`}
            role="radiogroup"
            aria-label={props.label}
        >
            <For each={props.choices}>
                {(id) => (
                    <label class="tile">
                        <input
                            type="radio"
                            name={`tiles-${props.name}`}
                            value={id}
                            checked={props.preference.get() === id}
                            onChange={() => props.preference.set(id)}
                        />
                        <span class="tile-face" aria-hidden="true">
                            {props.children(id)}
                        </span>
                        <span class="tile-name">{props.caption(id)}</span>
                    </label>
                )}
            </For>
        </div>
    );
}
