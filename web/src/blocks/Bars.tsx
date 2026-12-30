// 横条图：名字在左，条从零起，数值写在条末；地方不够时名字写到条的上面。一组里只突出一根。

import { createMemo, For, Show } from "solid-js";
import type { BarsBlock } from "../api/client";
import Chart, { Value, type Readout } from "./Chart";
import Title from "../ui/Title";
import { doubtOf, sourcing } from "./backing";
import CiteChip, { chipWidth } from "./Cite";
import { useBlocks } from "./context";
import { createFocus, createWidth, stepping } from "./focus";
import { bare } from "./naming";
import { decimals, gap, num, withUnit, type Better } from "./numbers";
import { barScale, distinct, textWidth } from "./plot";
import { s } from "./strings";
import { barsTable } from "./tables";

type Bar = BarsBlock["items"][number] & { index: number };

/** 名字写在条的左边时，最多占整张图的几成 */
const NAME = 0.38;
/** 最长的条至少占整张图的几成；再短就看不出谁长谁短 */
const LEAST = 0.36;
/** 比这宽时组名写在条的左边 */
const WIDE = 560;

const widest = (texts: string[], size: number, most: number) =>
    Math.min(most, Math.max(...texts.map((text) => textWidth(text, size))));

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
    let body!: HTMLDivElement;
    const blocks = useBlocks();
    const focus = createFocus();
    const width = createWidth(() => body);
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
    const doubt = (bar: Bar) => doubtOf(bar.cite, sources().some);
    /** 这根条自己的出处；全图同一处时写在图下 */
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
    const chip = (bar: Bar) => {
        const cite = own(bar);
        return cite ? chipWidth(blocks(), cite, { beside: beside(bar) }) : 0;
    };
    /** 数值写在条末，按它的宽度留出地方；突出的那根用半粗，按大一号估 */
    const scaled = (extra: (bar: Bar) => number) =>
        barScale(
            bars().map((bar) => ({
                size: bar.value / span(),
                room: 8 + textWidth(text(bar.value), 14.5) + extra(bar),
            })),
        );
    const label = createMemo(() =>
        widest(
            bars().map((bar) => bar.label),
            14,
            220,
        ),
    );
    const group = createMemo(() =>
        widest(
            groups().map((group) => group.name),
            13,
            132,
        ),
    );
    const grouped = () => groups().length > 1;
    const inline = createMemo(() => scaled(chip));
    /** 名字在左、出处在右，条剩不下多少时，把它们写到条的上面 */
    const stacked = createMemo(() => {
        const left =
            Math.min(label(), width() * NAME) +
            12 +
            (grouped() && width() >= WIDE ? group() + 20 : 0);
        return inline().reach(width() - left) < width() * LEAST;
    });
    const sized = createMemo(() => (stacked() ? scaled(() => 0) : inline()));
    const source = (bar: Bar) => (
        <Show when={own(bar)}>
            {(cite) => (
                <CiteChip
                    cite={cite()}
                    about="number"
                    says={`${bar.value}`}
                    beside={beside(bar)}
                />
            )}
        </Show>
    );

    return (
        <Chart
            kind="bars"
            title={props.block.title}
            rest={props.block.better && s[props.block.better]}
            readout={readout()}
            data={barsTable(props.block)}
            omitted={props.block.omitted}
            doubts={bars().map(doubt)}
            note={props.block.note}
            cite={sources().common}
            about="number"
            onKey={(e) => focus.key(e, stepping(shown().length))}
            onLeave={() => focus.hover(-1)}
            onBlur={focus.clear}
        >
            <div
                ref={(el) => (body = el)}
                class="bk-bars-body"
                classList={{
                    signed: bars().some((bar) => bar.value < 0),
                    grouped: grouped(),
                    stacked: stacked(),
                    aimed: focus.at() >= 0,
                }}
                style={{
                    "--unit": sized().unit,
                    "--zero": sized().zero,
                    "--label": `min(${label()}px, ${NAME * 100}cqi)`,
                    "--group": `${group()}px`,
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
                                            <Show when={stacked()}>
                                                {source(bar)}
                                            </Show>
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
                                                <b>
                                                    <Value doubt={doubt(bar)}>
                                                        {text(bar.value)}
                                                    </Value>
                                                    <Show when={!stacked()}>
                                                        {source(bar)}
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
