// 关键数字。写了对照基线的才放大；没有基线的数字只是一行陈述。

import { createMemo, For, Show } from "solid-js";
import type { StatsBlock } from "../api/client";
import Title from "../ui/Title";
import CiteChip, { doubtful, sourcing } from "./Cite";
import { Notes } from "./Chart";
import { Inline } from "./Rich";
import { s } from "./strings";

/** 数字和贴着它的单位分开，单位可以小一号 */
export function splitValue(value: string, unit: string): [string, string] {
    const found = /^([^\p{L}%‰]*[\d.,]+)\s*([%‰×x倍]|[\p{L}/]+.*)?$/u.exec(
        value.trim(),
    );
    if (!found) return [value, unit];
    const [, digits, own = ""] = found;
    return [digits, [own, own === unit ? "" : unit].filter(Boolean).join("")];
}

export default function Stats(props: { block: StatsBlock }) {
    const items = () => props.block.items;
    const sources = createMemo(() =>
        sourcing(items().map((item) => item.cite)),
    );
    return (
        <figure class="bk-stats">
            <Show when={props.block.title}>
                <h3 class="ui-headline">
                    <Title text={props.block.title} />
                </h3>
            </Show>
            <ul
                style={{ "--count": items().length }}
                classList={{ single: items().length === 1 }}
            >
                <For each={items()}>
                    {(item) => {
                        const parts = () => splitValue(item.value, item.unit);
                        const unsure = () => doubtful(item.cite, sources());
                        return (
                            <li classList={{ plain: !item.note }}>
                                <p
                                    class="bk-stat"
                                    classList={{ doubtful: unsure() }}
                                    title={unsure() ? s.missing : undefined}
                                >
                                    {parts()[0]}
                                    <Show when={parts()[1]}>
                                        <small>{parts()[1]}</small>
                                    </Show>
                                </p>
                                <p class="bk-stat-label">
                                    {item.label}
                                    <Show when={!sources().common && item.cite}>
                                        {(cite) => (
                                            <CiteChip
                                                cite={cite()}
                                                about="number"
                                            />
                                        )}
                                    </Show>
                                </p>
                                <Show when={item.note}>
                                    <p class="bk-stat-note">
                                        <Inline text={item.note} />
                                    </p>
                                </Show>
                            </li>
                        );
                    }}
                </For>
            </ul>
            <Notes cite={sources().common} about="number" />
        </figure>
    );
}
