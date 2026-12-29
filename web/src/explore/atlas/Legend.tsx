// 图例：三种符号各是什么（点一下只留或去掉这一种），以及远近、高低怎么读。

import { For, Show } from "solid-js";
import { KINDS, type Chart } from "./chart";
import type { Model } from "./model";
import { Mark } from "./parts";
import { kindName, s } from "./strings";

export default function Legend(props: { chart: Chart; model: Model }) {
    const kinds = () =>
        KINDS.map((kind) => ({
            kind,
            count: props.chart.papers.filter((paper) => paper.kind === kind)
                .length,
        })).filter(({ count }) => count);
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
                                {kindName[kind]}
                                <small>{count}</small>
                            </button>
                        )}
                    </For>
                </div>
            </Show>
            <p>
                <For each={s.hint[props.model.lens()]}>
                    {(half) => <span>{half}</span>}
                </For>
            </p>
        </div>
    );
}
