// 时间条：每个月有几篇论文。拖出一段就只看这一段，拖住这一段可以整体平移；
// 播放是附加的，按先后重演一遍。读数固定在左边，悬停时换成那个月的。

import { createMemo, createSignal, For, Show } from "solid-js";
import Icon from "../../components/Icon";
import type { Chart, Paper } from "./chart";
import type { Model, Span } from "./model";
import { clamp } from "./motion";
import type { Player } from "./play";
import { binOf, stripOf } from "./strip";
import { s, spanText } from "./strings";

type Edge = "from" | "to";
const STEPS: Record<string, number> = {
    ArrowLeft: -1,
    ArrowDown: -1,
    ArrowRight: 1,
    ArrowUp: 1,
    PageDown: -12,
    PageUp: 12,
    Home: -Infinity,
    End: Infinity,
};

export default function TimeStrip(props: {
    chart: Chart;
    model: Model;
    calendar: Span;
    player: Player;
    /** 四季度小图是否展开；不够比较时没有这个按钮 */
    quarters?: { open: boolean; toggle(): void };
}) {
    const { model } = props;
    let track!: HTMLDivElement;
    const [over, setOver] = createSignal<number>();

    const strip = createMemo(() =>
        stripOf(
            props.chart.papers.filter((paper) => model.kinds().has(paper.kind)),
            props.calendar,
        ),
    );
    const last = () => strip().bins.length - 1;
    const percent = (slot: number) => `${(slot / strip().bins.length) * 100}%`;
    /** 区间盖住第几格到第几格 */
    const range = createMemo((): [number, number] => {
        const span = model.span();
        return span
            ? [
                  Math.floor(binOf(strip(), span[0])),
                  Math.floor(binOf(strip(), span[1])),
              ]
            : [0, last()];
    });
    const isle = () => {
        const choice = model.choice();
        return choice?.kind === "isle" ? choice.isle : undefined;
    };
    const share = (papers: readonly Paper[]) =>
        `${Math.min(1, papers.length / strip().tallest) * 100}%`;
    /** 没有日期的论文，看全部时间时才在场 */
    const undated = () =>
        [...model.present()].filter(({ month }) => month === undefined).length;
    const years = createMemo(() =>
        strip().bins.flatMap(({ span: [from] }, slot) =>
            from % 12 === 0 &&
            // 紧挨着「更早」和右边缘的放不下
            slot > (strip().earlier ? 6 : 0) &&
            slot < strip().bins.length * 0.97
                ? [{ slot, text: s.year(from / 12) }]
                : [],
        ),
    );

    const select = (a: number, b: number) => {
        const { bins } = strip();
        const [i, j] = a < b ? [a, b] : [b, a];
        props.player.stop();
        model.setSpan(
            i === 0 && j === last()
                ? undefined
                : [bins[i].span[0], bins[j].span[1]],
        );
    };
    const slotAt = (e: PointerEvent) => {
        const { left, width } = track.getBoundingClientRect();
        return clamp(
            Math.floor(((e.clientX - left) / width) * (last() + 1)),
            0,
            last(),
        );
    };
    const grab = (e: PointerEvent) => {
        if (e.button || !e.isPrimary) return;
        const edge = (e.target as Element).closest<HTMLElement>("[data-edge]")
            ?.dataset.edge as Edge | undefined;
        const from = slotAt(e);
        const [a, b] = range();
        const inside = !edge && !!model.span() && from >= a && from <= b;
        const anchor = edge === "from" ? b : edge === "to" ? a : from;
        let moved = false;
        track.setPointerCapture(e.pointerId);
        const held = new AbortController();
        const { signal } = held;
        track.addEventListener(
            "pointermove",
            (m) => {
                const to = slotAt(m);
                setOver(undefined);
                if (!moved && to === from) return;
                moved = true;
                if (!inside) select(anchor, to);
                else {
                    const by = clamp(to - from, -a, last() - b);
                    select(a + by, b + by);
                }
            },
            { signal },
        );
        const finish = () => {
            held.abort();
            if (moved || edge) return;
            // 再点一次同一个月就放开
            if (inside && a === b) model.setSpan(undefined);
            else select(from, from);
        };
        track.addEventListener("pointerup", finish, { signal });
        track.addEventListener("pointercancel", () => held.abort(), { signal });
    };
    const nudge = (edge: Edge, e: KeyboardEvent) => {
        const step = STEPS[e.key];
        if (!step) return;
        e.preventDefault();
        e.stopPropagation();
        const [a, b] = range();
        if (edge === "from") select(clamp(a + step, 0, b), b);
        else select(a, clamp(b + step, a, last()));
    };

    const monthText = (slot: number) => {
        const { bins, earlier } = strip();
        return earlier && slot === 0
            ? s.before(bins[1].span[0] / 12)
            : spanText(bins[slot].span);
    };
    const reading = () => {
        const { bins } = strip();
        const slot = over();
        const clock = model.clock();
        const span = model.span();
        if (clock !== undefined) {
            const month = Math.floor(clock);
            return {
                text: spanText([month, month]),
                count: model.present().size,
                rest: 0,
            };
        }
        if (slot !== undefined && bins[slot])
            return {
                text: monthText(slot),
                count: bins[slot].papers.length,
                rest: 0,
            };
        return {
            text: span ? spanText(span) : s.wholeSpan,
            count: model.present().size - undated(),
            rest: undated(),
        };
    };
    const Bar = (own: { papers: readonly Paper[]; hue?: number }) => (
        <Show when={own.papers.length}>
            <b
                classList={{ hued: own.hue !== undefined }}
                style={{ "--hue": own.hue, height: share(own.papers) }}
            />
        </Show>
    );
    const Handle = (own: { edge: Edge }) => {
        const slot = () => range()[own.edge === "from" ? 0 : 1];
        return (
            <span
                role="slider"
                tabindex="0"
                class="atlas-strip-edge"
                data-edge={own.edge}
                style={{
                    left: percent(slot() + (own.edge === "to" ? 1 : 0)),
                }}
                aria-label={own.edge === "from" ? s.stripFrom : s.stripTo}
                aria-valuemin={0}
                aria-valuemax={last()}
                aria-valuenow={slot()}
                aria-valuetext={monthText(slot())}
                onKeyDown={(e) => nudge(own.edge, e)}
            />
        );
    };

    return (
        <section class="atlas-strip ui-glass" aria-label={s.strip}>
            <div class="atlas-strip-reading">
                <strong>{reading().text}</strong>
                <span>
                    {s.count(reading().count)}
                    <Show when={reading().rest}>
                        {(rest) => <em>{s.alsoUndated(rest())}</em>}
                    </Show>
                    <Show when={model.span()}>
                        <button
                            type="button"
                            class="ui-link"
                            onClick={() => model.setSpan(undefined)}
                        >
                            {s.wholeSpan}
                        </button>
                    </Show>
                </span>
            </div>
            <div
                ref={(el) => (track = el)}
                class="atlas-strip-track"
                classList={{ "has-span": !!model.span() }}
                onPointerDown={grab}
                onPointerMove={(e) => {
                    if (!e.buttons) setOver(slotAt(e));
                }}
                onPointerLeave={() => setOver(undefined)}
                onDblClick={() => model.setSpan(undefined)}
            >
                <div class="atlas-strip-bars" aria-hidden="true">
                    <For each={strip().bins}>
                        {(bin, i) => (
                            <i
                                classList={{
                                    out: i() < range()[0] || i() > range()[1],
                                    over: over() === i(),
                                    cut: bin.papers.length > strip().tallest,
                                }}
                            >
                                <Bar papers={bin.papers} />
                                <Show when={isle()}>
                                    {(isle) => (
                                        <Bar
                                            hue={isle().hue}
                                            papers={bin.papers.filter(
                                                (paper) =>
                                                    paper.isle === isle().index,
                                            )}
                                        />
                                    )}
                                </Show>
                            </i>
                        )}
                    </For>
                </div>
                <div class="atlas-strip-years" aria-hidden="true">
                    <Show when={strip().earlier}>
                        <span style={{ left: "0" }}>{s.earlier}</span>
                    </Show>
                    <For each={years()}>
                        {({ slot, text }) => (
                            <span style={{ left: percent(slot) }}>{text}</span>
                        )}
                    </For>
                </div>
                <Show when={model.span()}>
                    <div
                        class="atlas-strip-span"
                        style={{
                            left: percent(range()[0]),
                            right: percent(last() - range()[1]),
                        }}
                    />
                </Show>
                <Handle edge="from" />
                <Handle edge="to" />
                <Show when={model.clock()}>
                    {(clock) => (
                        <div
                            class="atlas-strip-now"
                            style={{ left: percent(binOf(strip(), clock())) }}
                        />
                    )}
                </Show>
            </div>
            <div class="atlas-strip-tools">
                <Show when={props.quarters}>
                    {(quarters) => (
                        <button
                            type="button"
                            class="ui-pill"
                            aria-expanded={quarters().open}
                            onClick={() => quarters().toggle()}
                        >
                            {s.quarters}
                        </button>
                    )}
                </Show>
                <button
                    type="button"
                    class="ui-icon"
                    aria-label={props.player.playing() ? s.pause : s.play}
                    title={props.player.playing() ? s.pause : s.play}
                    onClick={() => props.player.toggle()}
                >
                    <Icon
                        name={props.player.playing() ? "pause" : "play"}
                        size={16}
                        weight="fill"
                    />
                </button>
            </div>
        </section>
    );
}
