// 今日 —— 每天一期：几张大卡，后面跟着按同一个理由排在一起的书架。

import { createMemo, createSignal, For, onCleanup, onMount } from "solid-js";
import { api, type TodayState } from "../../api/client";
import PageHeader from "../../ui/PageHeader";
import { createPolled } from "../polled";
import { arrange, columnsFor } from "./arrange";
import StoryCard from "./StoryCard";
import { s } from "./strings";
import "./today.css";

export default function TodayPage() {
    let rows!: HTMLDivElement;
    const [columns, setColumns] = createSignal(2);
    const today = createPolled<TodayState>(
        () => api.today(""),
        (state) => state.job.status === "running",
    );
    onMount(() => {
        void today.refresh();
        const measure = () => setColumns(columnsFor(rows.clientWidth));
        const watch = new ResizeObserver(measure);
        watch.observe(rows);
        measure();
        onCleanup(() => watch.disconnect());
    });
    const edition = () => today.data()?.edition ?? undefined;
    const layout = createMemo(() =>
        arrange(edition()?.stories ?? [], columns()),
    );
    return (
        <main class="page headed wide today">
            <PageHeader title={s.title} note={edition()?.intro} />
            <div class="today-rows" ref={(el) => (rows = el)}>
                <For each={layout()}>
                    {(row) => (
                        <div class="today-row">
                            <For each={row}>
                                {({ item, span }) => (
                                    <StoryCard
                                        story={item}
                                        papers={item.papers.flatMap(
                                            (key) =>
                                                edition()?.papers[key] ?? [],
                                        )}
                                        span={span}
                                        onOpen={() => {}}
                                    />
                                )}
                            </For>
                        </div>
                    )}
                </For>
            </div>
        </main>
    );
}
