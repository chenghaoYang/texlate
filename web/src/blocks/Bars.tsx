// 横条图：名字在左，条从零起，数值写在条末。一组里只突出一根。

import { createMemo, For, Show } from "solid-js";
import type { BarsBlock } from "../api/client";
import Chart, { type Readout } from "./Chart";
import Title from "../ui/Title";
import CiteChip, { chipWidth, doubtful, sourcing } from "./Cite";
import { useBlocks } from "./context";
import { createFocus, stepping } from "./focus";
import { bare } from "./naming";
import { decimals, gap, num, withUnit, type Better } from "./numbers";
import { barScale, distinct, textWidth } from "./plot";
import { s } from "./strings";

type Bar = BarsBlock["items"][number] & { index: number };

const beats = (a: number, b: number, better: Better) =>
    better === "lower" ? a < b : a > b;

/** 一组里要突出的那根：作者标了就用标的；只在别的组里标了时，跟着同名的那根；
 *  全都没标时是最好的一根 */
export function leading(
    bars: Bar[],
    better: Better,
    named: readonly string[],
): Bar | undefined {
    const marked = bars.find((bar) => bar.highlight);
    if (marked) return marked;
    if (named.length) return bars.find((bar) => named.includes(bar.label));
    if (!better) return undefined;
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
    const blocks = useBlocks();
    const focus = createFocus();
    const bars = createMemo<Bar[]>(() =>
        props.block.items.map((bar, index) => ({
            ...bar,
            label: bare(bar.label),
            group: bare(bar.group),
            index,
        })),
    );
    const groups = createMemo(() => {
        const named = bars()
            .filter((bar) => bar.highlight)
            .map((bar) => bar.label);
        return distinct(bars().map((bar) => bar.group)).map((name) => {
            const mine = bars().filter((bar) => bar.group === name);
            return {
                name,
                bars: mine,
                lead: leading(mine, props.block.better, named),
            };
        });
    });
    // 分组后显示顺序可能与给出的顺序不同，键盘按看到的顺序走
    const shown = createMemo(() => groups().flatMap((group) => group.bars));
    const digits = createMemo(() => decimals(bars().map((bar) => bar.value)));
    const text = (value: number) =>
        withUnit(num(value, digits()), props.block.unit);
    const span = createMemo(() => {
        const values = bars().map((bar) => bar.value);
        return Math.max(0, ...values) - Math.min(0, ...values) || 1;
    });
    const sources = createMemo(() => sourcing(bars().map((bar) => bar.cite)));
    /** 写在这根条后面的出处；全图同一处时写在图下 */
    const own = (bar: Bar) =>
        !sources().common && bar.cite?.found ? bar.cite : undefined;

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
        };
    };
    const beside = (bar: Bar) => [bar.group, bar.label];
    /** 条末的字有多宽：数值，加上它自己的页码标签。突出的那根用半粗，按大一号估 */
    const room = (bar: Bar) => {
        const cite = own(bar);
        const chip = cite
            ? chipWidth(blocks(), cite, { beside: beside(bar) })
            : 0;
        return 8 + textWidth(text(bar.value), 14.5) + chip;
    };
    const sized = createMemo(() =>
        barScale(
            bars().map((bar) => ({
                size: bar.value / span(),
                room: room(bar),
            })),
        ),
    );
    const widest = (texts: string[], size: number, most: number) =>
        `${Math.min(most, Math.max(...texts.map((text) => textWidth(text, size))))}px`;

    return (
        <Chart
            kind="bars"
            title={props.block.title}
            rest={props.block.better && s[props.block.better]}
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
            onKey={(e) => focus.key(e, stepping(shown().length))}
            onLeave={() => focus.hover(-1)}
            onBlur={focus.clear}
        >
            <div
                class="bk-bars-body"
                classList={{
                    signed: bars().some((bar) => bar.value < 0),
                    grouped: groups().length > 1,
                    aimed: focus.at() >= 0,
                }}
                style={{
                    "--unit": sized().unit,
                    "--zero": sized().zero,
                    "--label": widest(
                        bars().map((bar) => bar.label),
                        13,
                        220,
                    ),
                    // 组名是半粗的，按大一号估
                    "--group": widest(
                        groups().map((group) => group.name),
                        13,
                        132,
                    ),
                }}
            >
                <For each={groups()}>
                    {(group) => (
                        <div class="bk-bars-group">
                            <Show when={group.name}>
                                <p>
                                    <Title text={group.name} />
                                </p>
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
                                                <Title text={bar.label} />
                                            </span>
                                            <span
                                                class="bk-bar-track"
                                                classList={{
                                                    minus: bar.value < 0,
                                                }}
                                                style={{
                                                    "--size": Math.abs(
                                                        bar.value / span(),
                                                    ),
                                                }}
                                            >
                                                <Show when={bar.value}>
                                                    <i />
                                                </Show>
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
                                                    <Show when={own(bar)}>
                                                        {(cite) => (
                                                            <CiteChip
                                                                cite={cite()}
                                                                about="number"
                                                                beside={beside(
                                                                    bar,
                                                                )}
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
