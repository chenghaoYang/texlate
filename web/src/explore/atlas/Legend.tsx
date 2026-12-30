// 图例：每种符号是什么，远近、大小和颜色怎么读。点一种论文就只留或去掉它；点空白就去看
// 下一处。

import { For, Show } from "solid-js";
import { KINDS, type Chart, type Gap } from "./chart";
import type { Model } from "./model";
import { Mark } from "./parts";
import { markName, s } from "./strings";

export default function Legend(props: {
    chart: Chart;
    model: Model;
    /** 正显示着列表：没有远近和大小可说 */
    listed: boolean;
    onGap(gap: Gap): void;
}) {
    const kinds = () =>
        KINDS.map((kind) => ({
            kind,
            count: props.chart.papers.filter((paper) => paper.kind === kind)
                .length,
        })).filter(({ count }) => count);
    /** 正看着第几处空白，从 0 数；没有在看时是 -1 */
    const gapAt = () => {
        const choice = props.model.choice();
        return choice?.kind === "gap"
            ? props.chart.gaps.indexOf(choice.gap)
            : -1;
    };
    return (
        <div class="atlas-legend ui-glass">
            <Show when={kinds().length > 1}>
                <div role="group" aria-label={s.kinds}>
                    <For each={kinds()}>
                        {({ kind, count }) => (
                            <button
                                type="button"
                                aria-pressed={props.model.kinds().has(kind)}
                                title={s[kind]}
                                onClick={() => props.model.toggleKind(kind)}
                            >
                                <Mark kind={kind} />
                                {markName[kind]}
                                <small>{count}</small>
                            </button>
                        )}
                    </For>
                </div>
            </Show>
            <Show when={props.chart.gaps.length}>
                {(count) => (
                    <button
                        type="button"
                        title={s.gapNext}
                        onClick={() =>
                            props.onGap(
                                props.chart.gaps[(gapAt() + 1) % count()],
                            )
                        }
                    >
                        <i class="atlas-mark is-gap" aria-hidden="true">
                            ?
                        </i>
                        {s.gaps}
                        <small>
                            {gapAt() < 0
                                ? count()
                                : `${gapAt() + 1}/${count()}`}
                        </small>
                    </button>
                )}
            </Show>
            <Show when={!props.listed}>
                <p>
                    <For each={s.hint[props.model.lens()]}>
                        {(line) => <span>{line}</span>}
                    </For>
                </p>
            </Show>
        </div>
    );
}
