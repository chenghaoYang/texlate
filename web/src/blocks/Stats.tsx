// 关键数字。一排数字同一个字号，按最宽的那个定；都没有对照时只是几行陈述，不放大。

import { createMemo, For, Show } from "solid-js";
import type { Cite, StatsBlock } from "../api/client";
import { doubtOf, sourcing } from "./backing";
import { Key, Notes, Omitted, Value } from "./Chart";
import Heading from "./Heading";
import { splitValue } from "./numbers";
import { textWidth } from "./plot";
import { Inline } from "./Rich";
import { Sourced } from "./Source";
import { s } from "./strings";

/** 单位字号与数字之比；三个字以上的单位再小一些，免得和数字抢 */
const unitScale = (unit: string) => ([...unit].length > 2 ? 0.4 : 0.52);

export default function Stats(props: { block: StatsBlock }) {
    const items = createMemo(() =>
        props.block.items.map((item) => {
            const [digits, small] = splitValue(item.value, item.unit);
            return { ...item, digits, small };
        }),
    );
    const sources = createMemo(() =>
        sourcing(items().map((item) => item.cite)),
    );
    const doubt = (cite: Cite | null) => doubtOf(cite, sources().some);
    /** 最宽的一个数字连同单位，是字号的几倍 */
    const widest = () =>
        Math.max(
            ...items().map(
                ({ digits, small }) =>
                    (textWidth(digits, 100) +
                        textWidth(small, 100) * unitScale(small)) /
                    92,
            ),
        );
    return (
        <figure class="bk-stats">
            <Heading text={props.block.title} />
            <ul
                data-count={items().length}
                classList={{ plain: items().every((item) => !item.note) }}
                style={{ "--widest": widest().toFixed(2) }}
            >
                <For each={items()}>
                    {(item) => {
                        const own = () =>
                            !sources().common && item.cite?.found
                                ? item.cite
                                : undefined;
                        return (
                            <li>
                                <p class="bk-stat">
                                    <Value doubt={doubt(item.cite)}>
                                        <Sourced cite={item.cite}>
                                            {item.digits}
                                            <Show when={item.small}>
                                                <small
                                                    style={{
                                                        "font-size": `${unitScale(item.small)}em`,
                                                    }}
                                                >
                                                    {item.small}
                                                </small>
                                            </Show>
                                        </Sourced>
                                    </Value>
                                </p>
                                <p class="bk-stat-label">
                                    <Inline
                                        text={item.label}
                                        cite={item.note ? undefined : own()}
                                        about="number"
                                    />
                                </p>
                                <Show when={item.note}>
                                    <p class="bk-stat-note">
                                        <Inline
                                            text={item.note}
                                            cite={own()}
                                            about="number"
                                            beside={[item.label]}
                                        />
                                    </p>
                                </Show>
                            </li>
                        );
                    }}
                </For>
            </ul>
            <Omitted count={props.block.omitted} />
            <Notes
                note={sources().common ? s.allFrom : undefined}
                cite={sources().common}
                about="number"
            />
            <Key doubts={items().map((item) => doubt(item.cite))} />
        </figure>
    );
}
