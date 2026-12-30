// 列表：与地图同样的内容，按方向分组。看不了地图、只用键盘或读屏时走这里；
// 选中、筛选和搜索与地图共用一份状态。

import { createEffect, createMemo, For, on, Show } from "solid-js";
import Title from "../../ui/Title";
import { byline, dragPapers } from "../papers";
import type { Chart, Paper } from "./chart";
import type { Model } from "./model";
import { clamp } from "./motion";
import { beneath, Mark, Swatch } from "./parts";
import { kindName, s } from "./strings";

export interface OutlineHandle {
    /** 上下走到相邻的一篇 */
    step(by: number): Paper | undefined;
    /** 焦点交给选中的那一行；什么都没选时是第一篇 */
    focus(): void;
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
            const choice = model.choice();
            // 选中的是一个方向时，从它的第一篇走起
            const isle = choice?.kind === "isle" && choice.isle.index;
            const at = now
                ? order().indexOf(now) + by
                : order().findIndex((paper) => paper.isle === isle);
            return order()[clamp(at, 0, order().length - 1)];
        },
        focus() {
            const [picked, first] = [
                '[aria-pressed="true"]',
                '[tabindex="0"]',
            ].map((css) => host.querySelector<HTMLElement>(css));
            (picked ?? first)?.focus();
        },
    });
    // 选中的一行跟着焦点走，滚动到看得见的地方
    createEffect(
        on(model.choice, (choice) => {
            const row = host.querySelector<HTMLElement>(
                choice?.kind === "papers"
                    ? `[data-index="${choice.papers.at(-1)!.index}"]`
                    : '[aria-pressed="true"]',
            );
            const show = () => row?.scrollIntoView({ block: "nearest" });
            show();
            // 远处的几段到了眼前才量出真正的高度，位置会跟着变
            requestAnimationFrame(show);
            if (host.contains(document.activeElement))
                row?.focus({ preventScroll: true });
        }),
    );
    const pressed = (kind: "isle" | "gap", id: string): boolean => {
        const choice = model.choice();
        return (
            (choice?.kind === "isle" &&
                kind === "isle" &&
                choice.isle.id === id) ||
            (choice?.kind === "gap" && kind === "gap" && choice.gap.id === id)
        );
    };
    return (
        <div
            ref={(el) => (host = el)}
            class="atlas-outline"
            role="region"
            aria-label={s.list}
        >
            <For
                each={groups()}
                fallback={<p class="atlas-facts">{s.filteredOut}</p>}
            >
                {({ isle, papers }) => (
                    <section>
                        <button
                            type="button"
                            class="atlas-outline-head"
                            aria-pressed={pressed("isle", isle.id)}
                            onClick={() =>
                                model.setChoice({ kind: "isle", isle })
                            }
                        >
                            <Swatch hue={isle.hue} />
                            <b>{isle.name}</b>
                            <small>{s.count(papers.length)}</small>
                        </button>
                        <div
                            role="listbox"
                            aria-multiselectable="true"
                            aria-label={isle.name}
                        >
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
                                        <Mark
                                            kind={paper.kind}
                                            hue={isle.hue}
                                        />
                                        <b>
                                            <Title text={paper.title} />
                                        </b>
                                        <small>
                                            {beneath(
                                                paper,
                                                byline({
                                                    ...paper.card,
                                                    published: "",
                                                }),
                                            )}
                                        </small>
                                        <small>
                                            {paper.card.published.slice(0, 4)}
                                        </small>
                                        <small>{kindName[paper.kind]}</small>
                                        <small>
                                            {s.citedLine(paper.cited)}
                                        </small>
                                    </div>
                                )}
                            </For>
                        </div>
                    </section>
                )}
            </For>
            <Show when={!model.matches() && props.chart.gaps.length}>
                <section>
                    <h2>{s.gaps}</h2>
                    <For each={props.chart.gaps}>
                        {(gap) => (
                            <button
                                type="button"
                                class="atlas-outline-row"
                                aria-pressed={pressed("gap", gap.id)}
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
