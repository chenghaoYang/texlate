// 列表：与地图同样的内容，按方向分组。看不了地图、只用键盘或读屏时走这里；
// 选中、筛选和搜索与地图共用一份状态。

import { createEffect, createMemo, For, on, Show } from "solid-js";
import Title from "../../ui/Title";
import { byline, dragPapers } from "../papers";
import type { Chart, Paper } from "./chart";
import type { Model } from "./model";
import { Mark, Swatch } from "./parts";
import { kindName, s } from "./strings";

export interface OutlineHandle {
    /** 上下走到相邻的一篇 */
    step(by: number): Paper | undefined;
}

export default function Outline(props: {
    chart: Chart;
    model: Model;
    ready(handle: OutlineHandle): void;
    onOpen(paper: Paper): void;
}) {
    let host!: HTMLDivElement;
    const { model } = props;
    const groups = createMemo(() => {
        const found = model.matches();
        const shown = found ? new Set(found) : model.present();
        return props.chart.isles
            .map((isle) => ({
                isle,
                papers: isle.papers.filter((paper) => shown.has(paper)),
            }))
            .filter(({ papers }) => papers.length);
    });
    const order = createMemo(() => groups().flatMap(({ papers }) => papers));
    props.ready({
        step(by) {
            const now = model.chosen().at(-1);
            const at = now ? order().indexOf(now) + by : 0;
            return order()[Math.max(0, Math.min(order().length - 1, at))];
        },
    });
    // 选中的一行跟着焦点走，滚动到看得见的地方
    createEffect(
        on(model.chosen, (papers) => {
            const row = host.querySelector<HTMLElement>(
                `[data-index="${papers.at(-1)?.index}"]`,
            );
            row?.scrollIntoView({ block: "nearest" });
            if (host.contains(document.activeElement))
                row?.focus({ preventScroll: true });
        }),
    );
    return (
        <div
            ref={(el) => (host = el)}
            class="atlas-outline"
            role="listbox"
            aria-multiselectable="true"
            aria-label={s.list}
        >
            <For
                each={groups()}
                fallback={<p class="atlas-facts">{s.filteredOut}</p>}
            >
                {({ isle, papers }) => (
                    <section role="group" aria-label={isle.name}>
                        <button
                            type="button"
                            class="atlas-outline-head"
                            aria-pressed={
                                model.choice()?.kind === "isle" &&
                                (model.choice() as { isle: unknown }).isle ===
                                    isle
                            }
                            onClick={() =>
                                model.setChoice({ kind: "isle", isle })
                            }
                        >
                            <Swatch hue={isle.hue} />
                            <b>{isle.name}</b>
                            <small>{s.count(papers.length)}</small>
                        </button>
                        <For each={papers}>
                            {(paper) => (
                                <div
                                    role="option"
                                    class="atlas-outline-row"
                                    data-index={paper.index}
                                    tabindex={
                                        (model.chosen().at(-1) ??
                                            order()[0]) === paper
                                            ? 0
                                            : -1
                                    }
                                    aria-selected={model
                                        .chosen()
                                        .includes(paper)}
                                    draggable="true"
                                    onDragStart={(e) =>
                                        dragPapers(e, [paper.card])
                                    }
                                    onClick={(e) =>
                                        e.shiftKey || e.metaKey
                                            ? model.toggle(paper)
                                            : model.choose([paper])
                                    }
                                    onDblClick={() => props.onOpen(paper)}
                                >
                                    <Mark kind={paper.kind} hue={isle.hue} />
                                    <b>
                                        <Title text={paper.title} />
                                    </b>
                                    <small>{byline(paper.card)}</small>
                                    <small>{kindName[paper.kind]}</small>
                                    <small>{s.citedLine(paper.cited)}</small>
                                </div>
                            )}
                        </For>
                    </section>
                )}
            </For>
            <Show when={!model.matches() && props.chart.gaps.length}>
                <section role="group" aria-label={s.gap}>
                    <h2>{s.gap}</h2>
                    <For each={props.chart.gaps}>
                        {(gap) => (
                            <button
                                type="button"
                                class="atlas-outline-row"
                                onClick={() =>
                                    model.setChoice({ kind: "gap", gap })
                                }
                            >
                                <i class="atlas-mark is-gap" aria-hidden="true">
                                    ?
                                </i>
                                <b>{gap.title}</b>
                                <small>
                                    {s.gapBetween(
                                        gap.isles[0].name,
                                        gap.isles[1].name,
                                    )}
                                </small>
                            </button>
                        )}
                    </For>
                </section>
            </Show>
        </div>
    );
}
