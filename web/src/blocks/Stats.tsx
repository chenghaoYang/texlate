// 关键数字。一排数字同一个字号，按最宽的那个定；都没有对照时只是几行陈述，不放大。

import { createMemo, For, Show } from "solid-js";
import type { StatsBlock } from "../api/client";
import Title from "../ui/Title";
import { doubtful, sourcing } from "./Cite";
import { Notes } from "./Chart";
import { splitValue } from "./numbers";
import { textWidth } from "./plot";
import { Inline } from "./Rich";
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
            <Show when={props.block.title}>
                <h3 class="ui-headline">
                    <Title text={props.block.title} />
                </h3>
            </Show>
            <ul
                data-count={items().length}
                classList={{ plain: items().every((item) => !item.note) }}
                style={{ "--widest": widest().toFixed(2) }}
            >
                <For each={items()}>
                    {(item) => {
                        const unsure = () => doubtful(item.cite, sources());
                        const own = () =>
                            sources().common ? undefined : item.cite;
                        return (
                            <li>
                                <p
                                    class="bk-stat"
                                    classList={{ doubtful: unsure() }}
                                    title={unsure() ? s.missing : undefined}
                                >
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
                                        />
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
