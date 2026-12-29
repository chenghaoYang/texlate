// 近四个季度并排：同一张地图画四遍，每张只让那一季的新论文隆起。
// 并排比较比看动画快，也看得准，所以它是看变化的主要办法。点一张只看那一季。

import { createEffect, createMemo, For, Show } from "solid-js";
import Icon from "../../components/Icon";
import { interfacePaper } from "../../theme/preferences";
import type { Chart } from "./chart";
import { createFit } from "./fit";
import type { Layout } from "./lenses";
import { readLook } from "./look";
import type { Model } from "./model";
import { Swatch } from "./parts";
import { createSmall } from "./small";
import type { Quarter } from "./strip";
import { s, spanText } from "./strings";

export default function Quarters(props: {
    chart: Chart;
    /** 按相似排列的布局；四张都用它，才看得出是哪里在长 */
    layout: Layout;
    model: Model;
    quarters: Quarter[];
    onClose(): void;
}) {
    let host!: HTMLElement;
    const canvases: HTMLCanvasElement[] = [];
    const most = createMemo(() =>
        Math.max(...props.quarters.map(({ papers }) => papers.length)),
    );
    const picked = ({ span }: Quarter) => {
        const now = props.model.span();
        return !!now && now[0] === span[0] && now[1] === span[1];
    };
    const fit = createFit(() => host);
    createEffect(() => {
        interfacePaper();
        fit();
        const small = createSmall(props.chart, props.layout, readLook(host));
        props.quarters.forEach(({ papers }, i) =>
            small?.draw(canvases[i], {
                papers,
                backdrop: props.model.kept(),
            }),
        );
        small?.dispose();
    });
    return (
        <section
            ref={(el) => (host = el)}
            class="atlas-quarters ui-glass"
            aria-label={s.quarters}
        >
            <For each={props.quarters}>
                {(quarter, i) => (
                    <button
                        type="button"
                        aria-pressed={picked(quarter)}
                        onClick={() =>
                            props.model.setSpan(
                                picked(quarter) ? undefined : quarter.span,
                            )
                        }
                    >
                        <canvas ref={(el) => (canvases[i()] = el)} />
                        <b>{spanText(quarter.span)}</b>
                        <span>
                            <strong
                                classList={{
                                    most: quarter.papers.length === most(),
                                }}
                            >
                                {s.count(quarter.papers.length)}
                            </strong>
                            <Show when={quarter.lead}>
                                {(lead) => (
                                    <>
                                        <Swatch hue={lead().isle.hue} />
                                        <em>
                                            {s.lead(
                                                lead().isle.call,
                                                lead().count,
                                            )}
                                        </em>
                                    </>
                                )}
                            </Show>
                        </span>
                    </button>
                )}
            </For>
            <button
                type="button"
                class="ui-icon atlas-quarters-close"
                aria-label={s.close}
                onClick={() => props.onClose()}
            >
                <Icon name="close" size={12} />
            </button>
        </section>
    );
}
