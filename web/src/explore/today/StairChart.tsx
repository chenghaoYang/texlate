// StairChart —— 故事页左侧的封面。卡片上的台阶在这里就是一张图：每级上面写数值，下面写名字，
// 底下一行说对照是什么；指到一级，这一行改说它和对照各是多少。点一级、或者用键盘走到一级按回车，
// 就打开原文里印着它的那一页。数据表、复制和键盘由图表外框管。

import { createMemo, For, Show } from "solid-js";
import type { Cite, PaperCard, Story } from "../../api/client";
import PaperArt from "../../art/PaperArt";
import { backing, sourcing } from "../../blocks/backing";
import Chart from "../../blocks/Chart";
import CiteChip from "../../blocks/Cite";
import {
    BlockScope,
    openCite,
    type BlockSurroundings,
} from "../../blocks/context";
import { createFocus, createHeight, stepping } from "../../blocks/focus";
import { num, splitValue, withUnit } from "../../blocks/numbers";
import { textWidth } from "../../blocks/plot";
import { s as bk } from "../../blocks/strings";
import { interfaceScheme } from "../../theme/preferences";
import Title from "../../ui/Title";
import { railInk, staircase } from "./cuts";
import { longestWord } from "./names";
import {
    groundOf,
    pageInset,
    type Flight,
    type Rail,
    type Stair,
} from "./stairs";
import { s } from "./strings";
import "./stairs.css";

/** 数值写在台阶上方要占的高度；对照线落在这里面时，数值让到线的上面 */
const ABOVE = 34;

/** 对照在每一级各是多少，照 shown 的单位写 */
const against = ({ values, shown }: Rail): string[] => {
    const [, unit] = splitValue(shown, "");
    return values.map((value) => withUnit(num(value), unit));
};

/** 几级常出自表里的同一行，同一句引文只留一次 */
const once = (cites: readonly Cite[]): Cite[] =>
    cites.filter(
        ({ quote }, i) => cites.findIndex((it) => it.quote === quote) === i,
    );

/** 一段字有几个字号那么宽 */
const em = (text: string) => textWidth(text, 100) / 100;

export default function StairChart(props: {
    story: Story;
    flight: Flight;
    papers: Record<string, PaperCard>;
}) {
    let marks!: HTMLOListElement;
    const focus = createFocus();
    const height = createHeight(() => marks);
    const stairs = () => props.flight.stairs;
    const scope = (): BlockSurroundings => ({
        papers: props.papers,
        // 一组数总是出自同一篇，右边的正文已经写着是哪篇
        plain: true,
    });
    const visit = ({ cite }: Stair) => openCite(scope(), [cite]);
    /** 手指没有悬停：先点一下看读数，再点同一级才离开故事 */
    const press = (e: MouseEvent, i: number) => {
        const touch = (e as PointerEvent).pointerType === "touch";
        if (touch && focus.at() !== i) focus.pin(i);
        else visit(stairs()[i]);
    };
    const key = (e: KeyboardEvent) => {
        const stair = stairs()[focus.at()];
        // 焦点在台阶下面的页码标签上时，回车归标签管
        const inside = e.target instanceof Element && marks.contains(e.target);
        if (e.key === "Enter" && stair && !inside) {
            e.preventDefault();
            visit(stair);
        } else focus.key(e, stepping(stairs().length));
    };
    const design = createMemo(() => {
        const { flight } = props;
        return staircase(
            flight,
            (scene) => ({
                ground: groundOf(scene, "page", flight.stairs.length),
            }),
            interfaceScheme(),
        );
    });
    const beside = createMemo(() => {
        const { rail } = props.flight;
        return rail && { ...rail, each: against(rail) };
    });
    /** 第 i 级旁边的对照，如「即时计算：2.5×」 */
    const compared = (i: number) => {
        const other = beside();
        return other && s.against(other.label, other.each[i]);
    };
    const sources = createMemo(() => sourcing(stairs().map((it) => it.cite)));
    const backings = createMemo(() => stairs().map((it) => backing(it.cite)));
    const own = ({ cite }: Stair) => (sources().common ? undefined : cite);
    /** 图例：对照是什么，从多少到多少 */
    const legend = ({ label, values, each }: Rail & { each: string[] }) => {
        const [low, high] = [Math.min(...values), Math.max(...values)].map(
            (value) => each[values.indexOf(value)],
        );
        return s.against(label, s.between(low, high));
    };
    /** 除了标题那级，别的数值一样大，按最宽的那个定 */
    const widest = createMemo(() =>
        Math.max(...stairs().map((it) => (it.lead ? 0 : em(it.shown)))),
    );
    /** 数值写在离台阶多高的地方：对照线正好压在字上时，挪到线的上面 */
    const foot = ({ share }: Stair, i: number) => {
        const line = props.flight.rail?.shares[i] ?? 0;
        const over = (line - share) * height();
        return over > -2 && over < ABOVE ? line : share;
    };

    return (
        <BlockScope value={scope}>
            <Chart
                kind="stairs"
                title={props.story.dek || props.story.title}
                rest={
                    <Show when={beside()}>
                        {(other) => (
                            <>
                                <i
                                    class="stair-swatch"
                                    style={{
                                        background: railInk(
                                            props.story.art.hue,
                                            interfaceScheme(),
                                        ),
                                    }}
                                />
                                <Title text={legend(other())} />
                            </>
                        )}
                    </Show>
                }
                readout={
                    stairs()[focus.at()] && {
                        value: stairs()[focus.at()].shown,
                        name: stairs()[focus.at()].label,
                        note: compared(focus.at()),
                    }
                }
                data={{
                    columns: [
                        s.column.name,
                        s.column.value,
                        ...(beside() ? [beside()!.label] : []),
                    ],
                    rows: stairs().map(({ label, shown }, i) => [
                        label,
                        shown,
                        ...(beside() ? [beside()!.each[i]] : []),
                    ]),
                    sources: sources().common
                        ? undefined
                        : stairs().map(({ cite }) => cite),
                }}
                cite={once(sources().common ?? [])}
                about="number"
                focus={focus}
                sources={backings()}
                onKey={key}
            >
                <PaperArt art={props.story.art} design={design()} />
                <ol
                    ref={(el) => (marks = el)}
                    class="stair-marks"
                    classList={{ aimed: focus.at() >= 0 }}
                    data-plot
                    style={{
                        "--plot": pageInset(stairs().length),
                        "--count": stairs().length,
                        "--widest": widest().toFixed(2),
                        "--long": Math.max(
                            ...stairs().map(({ label }) => longestWord(label)),
                        ).toFixed(2),
                    }}
                >
                    <For each={stairs()}>
                        {(stair, i) => (
                            <li
                                classList={{
                                    lead: stair.lead,
                                    on: focus.at() === i(),
                                }}
                                style={{
                                    "--share": stair.share,
                                    "--foot": foot(stair, i()),
                                    "--i": i(),
                                }}
                                onPointerEnter={(e) => {
                                    if (e.pointerType !== "touch")
                                        focus.hover(i());
                                }}
                                onClick={(e) => press(e, i())}
                            >
                                <i aria-hidden="true" />
                                <b
                                    style={
                                        stair.lead
                                            ? {
                                                  "--widest": em(
                                                      stair.shown,
                                                  ).toFixed(2),
                                              }
                                            : undefined
                                    }
                                >
                                    {stair.shown}
                                </b>
                                <div>
                                    <span class="stair-name">
                                        <Title text={stair.label} />
                                    </span>
                                    <Show when={compared(i())}>
                                        {(text) => (
                                            <span class="sr-only">
                                                {text()}
                                            </span>
                                        )}
                                    </Show>
                                    <Show
                                        when={own(stair)}
                                        fallback={
                                            <span class="sr-only">
                                                {bk.openCite(
                                                    "",
                                                    stair.cite.page,
                                                )}
                                            </span>
                                        }
                                    >
                                        {(cite) => (
                                            <p>
                                                <CiteChip
                                                    cite={cite()}
                                                    about="number"
                                                    tight
                                                />
                                            </p>
                                        )}
                                    </Show>
                                </div>
                            </li>
                        )}
                    </For>
                </ol>
            </Chart>
        </BlockScope>
    );
}
