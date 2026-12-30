// 近十二个月每月有多少新论文。最近三个月上色，结论就是拿它们和再往前三个月比出来的。
// 知道同一批分类一共投了多少篇时画占比：投稿的总数年年在涨，光看篇数什么都在变多。

import { createMemo, For, Show } from "solid-js";
import type { Month } from "../../api/client";
import Chart, { type Readout } from "../../blocks/Chart";
import { createFocus, stepping } from "../../blocks/focus";
import type { Direction } from "./directions";
import { colourOf } from "./look";
import { monthText, s } from "./strings";

/** 下结论时拿来比的月数 */
const SPAN = 3;
/** 同一批分类当月一共多少篇；还没有统计时不给 */
type Counted = Month & { total?: number };

const percent = (share: number): string => `${(share * 100).toFixed(1)}%`;
const mean = (values: readonly number[]): number =>
    values.reduce((sum, value) => sum + value, 0) / values.length;

export default function Trend(props: { direction: Direction }) {
    const months = () => props.direction.months as Counted[];
    const known = createMemo(() => months().every(({ total }) => total));
    const sizes = createMemo(() =>
        months().map(({ count, total }) => (known() ? count / total! : count)),
    );
    const top = () => Math.max(...sizes()) || 1;
    const shareAt = (i: number) => (known() ? percent(sizes()[i]) : "");
    const compared = () => {
        const late = sizes().slice(-SPAN);
        const early = sizes().slice(-2 * SPAN, -SPAN);
        return known() && props.direction.trend && early.length === SPAN
            ? s.shares(percent(mean(late)), percent(mean(early)))
            : s.counts;
    };
    const focus = createFocus();
    const readout = (): Readout | undefined => {
        const month = months()[focus.at()];
        return (
            month && {
                name: monthText(month.month),
                value: s.papers(month.count.toLocaleString("en-US")),
                note: known() ? s.share(shareAt(focus.at())) : undefined,
            }
        );
    };
    return (
        <Show when={months().length}>
            <div
                class="block interest-trend hued"
                style={{ "--hue": colourOf(props.direction) }}
            >
                <Chart
                    kind="months"
                    title={
                        props.direction.trend
                            ? s.trends[props.direction.trend]
                            : s.counts
                    }
                    rest={compared()}
                    readout={readout()}
                    data={{
                        columns: [
                            s.monthHead,
                            s.countHead,
                            ...(known() ? [s.shareHead] : []),
                        ],
                        rows: months().map(({ month, count }, i) => [
                            monthText(month),
                            count.toLocaleString("en-US"),
                            ...(known() ? [shareAt(i)] : []),
                        ]),
                    }}
                    onKey={(e) => focus.key(e, stepping(months().length))}
                    onLeave={() => focus.hover(-1)}
                    onBlur={focus.clear}
                >
                    <div class="months">
                        <For each={sizes()}>
                            {(size, i) => (
                                <i
                                    classList={{
                                        late: i() >= sizes().length - SPAN,
                                        on: i() === focus.at(),
                                    }}
                                    onPointerEnter={() => focus.hover(i())}
                                    onClick={() => focus.pin(i())}
                                >
                                    <i style={{ "--size": size / top() }} />
                                </i>
                            )}
                        </For>
                    </div>
                    <p class="bk-axis months-axis">
                        <span>{monthText(months()[0].month)}</span>
                        <span>{monthText(months().at(-1)!.month)}</span>
                    </p>
                </Chart>
            </div>
        </Show>
    );
}
