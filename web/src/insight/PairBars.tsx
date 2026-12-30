// 早期的文字版里成对的数：两根横条，从零起，说的那一根用强调色。

import { For, Show } from "solid-js";
import type { Pair } from "./pairs";

/** 同一句话就在上面，读屏不必再念一遍 */
export default function PairBars(props: { text: string }) {
    return (
        <div class="insight-pairs" aria-hidden="true">
            <For each={JSON.parse(props.text) as Pair[]}>
                {({ name, bars, lead }) => (
                    <div>
                        <Show when={name}>
                            <p>{name}</p>
                        </Show>
                        <For each={bars}>
                            {({ text, share }, i) => (
                                <div classList={{ lead: i() === lead }}>
                                    <i style={{ "--share": share }} />
                                    <span>{text}</span>
                                </div>
                            )}
                        </For>
                    </div>
                )}
            </For>
        </div>
    );
}
