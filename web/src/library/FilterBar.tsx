// 清单上方的一行：可以叠加的筛选标签，右边是封面大小与排序。

import { For, Show } from "solid-js";
import Icon from "../components/Icon";
import { colonJoin } from "../i18n";
import { showMenu } from "../ui/menu";
import type { Desk } from "./desk";
import { MARKS, STATES } from "./filters";
import { s } from "./strings";
import { layout, SIZE, size, sort, SORTS } from "./view";

export default function FilterBar(props: { desk: Desk }) {
    const { desk } = props;
    return (
        <div class="lib-filters">
            <div class="lib-chips" role="group" aria-label={s.filters}>
                <For each={[...STATES, ...MARKS]}>
                    {(tag) => (
                        <Show
                            when={
                                desk.counts().get(tag) || desk.tags().has(tag)
                            }
                        >
                            <button
                                type="button"
                                class="lib-chip"
                                aria-pressed={desk.tags().has(tag)}
                                onClick={() => desk.toggleTag(tag)}
                            >
                                {s.tags[tag]}
                                <small>{desk.counts().get(tag) ?? 0}</small>
                            </button>
                        </Show>
                    )}
                </For>
            </div>
            <Show when={layout.get() === "covers"}>
                <label class="ui-slider lib-size" title={s.size}>
                    <Icon name="grid" size={13} />
                    <input
                        type="range"
                        aria-label={s.size}
                        min={SIZE.min}
                        max={SIZE.max}
                        step={SIZE.step}
                        value={size.get()}
                        style={{
                            "--fill": `${((size.get() - SIZE.min) / (SIZE.max - SIZE.min)) * 100}%`,
                        }}
                        onInput={(e) => size.set(e.currentTarget.valueAsNumber)}
                        onDblClick={() => size.set(SIZE.initial)}
                    />
                </label>
            </Show>
            <button
                type="button"
                class="lib-sort"
                aria-haspopup="menu"
                aria-label={colonJoin(s.sort, s.sorts[desk.order()])}
                onClick={(e) =>
                    showMenu(
                        e.currentTarget,
                        SORTS.filter(
                            (by) => by !== "group" || !desk.scope(),
                        ).map((by) => ({
                            label: s.sorts[desk.orderBy(by)],
                            checked: desk.order() === desk.orderBy(by),
                            run: () => sort.set(by),
                        })),
                    )
                }
            >
                {s.sorts[desk.order()]}
                <Icon name="chevronDown" size={11} />
            </button>
        </div>
    );
}
