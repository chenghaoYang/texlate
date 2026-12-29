// 横条图：名字在左，条从零起，数值写在条末。一组里只突出一根。

import { createMemo, For, Show } from "solid-js";
import type { BarsBlock } from "../api/client";
import Chart, { type Readout } from "./Chart";
import CiteChip, { doubtful, sourcing } from "./Cite";
import { createFocus } from "./focus";
import { decimals, gap, num, withUnit, type Better } from "./numbers";
import { distinct, textWidth } from "./plot";
import { s } from "./strings";

type Bar = BarsBlock["items"][number] & { index: number };

const beats = (a: number, b: number, better: Better) =>
    better === "lower" ? a < b : a > b;

/** 一组里要突出的那根：作者标了就用标的，否则是最好的一根 */
export function leading(bars: Bar[], better: Better): Bar | undefined {
    const marked = bars.find((bar) => bar.highlight);
    if (marked || !better) return marked;
    return bars.reduce((best, bar) =>
        beats(bar.value, best.value, better) ? bar : best,
    );
}

/** 与谁比：突出的那根比其余最好的，其余的比突出的那根 */
export function rival(
    bar: Bar,
    bars: Bar[],
    lead: Bar | undefined,
    better: Better,
): Bar | undefined {
    if (lead && bar !== lead) return lead;
    const others = bars.filter((other) => other !== bar);
    if (!others.length) return undefined;
    return others.reduce((best, other) =>
        beats(other.value, best.value, better) ? other : best,
    );
}

export default function Bars(props: { block: BarsBlock }) {
    const focus = createFocus();
    const bars = createMemo<Bar[]>(() =>
        props.block.items.map((bar, index) => ({ ...bar, index })),
    );
    const groups = createMemo(() =>
        distinct(bars().map((bar) => bar.group)).map((name) => {
            const mine = bars().filter((bar) => bar.group === name);
            return {
                name,
                bars: mine,
                lead: leading(mine, props.block.better),
            };
        }),
    );
    // 分组后显示顺序可能与给出的顺序不同，键盘按看到的顺序走
    const shown = createMemo(() => groups().flatMap((group) => group.bars));
    const digits = createMemo(() => decimals(bars().map((bar) => bar.value)));
    const text = (value: number) =>
        withUnit(num(value, digits()), props.block.unit);
    const range = createMemo(() => {
        const values = bars().map((bar) => bar.value);
        const low = Math.min(0, ...values);
        const high = Math.max(0, ...values);
        return { low, span: high - low || 1 };
    });
    const share = (value: number) => (value - range().low) / range().span;
    const sources = createMemo(() => sourcing(bars().map((bar) => bar.cite)));

    const readout = (): Readout | undefined => {
        const bar = shown()[focus.at()];
        if (!bar) return undefined;
        const group = groups().find((item) => item.name === bar.group)!;
        const other = rival(bar, group.bars, group.lead, props.block.better);
        const diff = other ? bar.value - other.value : 0;
        const by = gap(diff, props.block.unit, s.points, digits());
        return {
            value: text(bar.value),
            name: [bar.label, bar.group].filter(Boolean).join(" · "),
            note: !other
                ? undefined
                : diff > 0
                  ? s.more(other.label, by)
                  : diff < 0
                    ? s.less(other.label, by)
                    : s.same(other.label),
            cite: bar.cite,
        };
    };
    const rest = () =>
        [
            props.block.better === "higher"
                ? s.higher
                : props.block.better === "lower"
                  ? s.lower
                  : "",
        ]
            .filter(Boolean)
            .join(" · ");
    // 突出的那根用半粗，比常规宽一成
    const widest = createMemo(() =>
        Math.max(...bars().map((bar) => textWidth(text(bar.value), 14.5))),
    );
    const labels = createMemo(() =>
        Math.max(...bars().map((bar) => textWidth(bar.label, 13))),
    );

    return (
        <Chart
            kind="bars"
            title={props.block.title}
            rest={rest()}
            readout={readout()}
            data={{
                columns: [
                    ...(groups().length > 1 ? [s.group] : []),
                    s.name,
                    props.block.unit || s.value,
                ],
                rows: shown().map((bar) => [
                    ...(groups().length > 1 ? [bar.group] : []),
                    bar.label,
                    num(bar.value, digits()),
                ]),
            }}
            note={props.block.note}
            cite={sources().common}
            about="number"
            onKey={(e) => focus.key(e, shown().length)}
            onLeave={() => focus.hover(-1)}
            onBlur={focus.clear}
        >
            <div
                class="bk-bars-body"
                classList={{
                    signed: range().low < 0,
                    grouped: groups().length > 1,
                    aimed: focus.at() >= 0,
                }}
                style={{
                    "--zero": share(0),
                    "--label": `${Math.min(labels(), 220)}px`,
                    "--value": `${widest()}px`,
                }}
            >
                <For each={groups()}>
                    {(group) => (
                        <div class="bk-bars-group">
                            <Show when={group.name}>
                                <p>{group.name}</p>
                            </Show>
                            <For each={group.bars}>
                                {(bar) => {
                                    const at = () => shown().indexOf(bar);
                                    return (
                                        <div
                                            class="bk-bar"
                                            classList={{
                                                lead: bar === group.lead,
                                                on: focus.at() === at(),
                                            }}
                                            onPointerEnter={() =>
                                                focus.hover(at())
                                            }
                                            onClick={() => focus.pin(at())}
                                        >
                                            <span class="bk-bar-name">
                                                {bar.label}
                                            </span>
                                            <span
                                                class="bk-bar-track"
                                                classList={{
                                                    minus: bar.value < 0,
                                                }}
                                                style={{
                                                    "--from": Math.min(
                                                        share(0),
                                                        share(bar.value),
                                                    ),
                                                    "--size": Math.abs(
                                                        share(bar.value) -
                                                            share(0),
                                                    ),
                                                }}
                                            >
                                                <i />
                                                <b
                                                    classList={{
                                                        doubtful: doubtful(
                                                            bar.cite,
                                                            sources(),
                                                        ),
                                                    }}
                                                    title={
                                                        doubtful(
                                                            bar.cite,
                                                            sources(),
                                                        )
                                                            ? s.missing
                                                            : undefined
                                                    }
                                                >
                                                    {text(bar.value)}
                                                    <Show
                                                        when={
                                                            !sources().common &&
                                                            bar.cite
                                                        }
                                                    >
                                                        {(cite) => (
                                                            <CiteChip
                                                                cite={cite()}
                                                                about="number"
                                                            />
                                                        )}
                                                    </Show>
                                                </b>
                                            </span>
                                        </div>
                                    );
                                }}
                            </For>
                        </div>
                    )}
                </For>
            </div>
        </Chart>
    );
}
