// 搜索命中的章节，点一下从那一节读起。

import { createMemo, For, Show } from "solid-js";
import Icon from "../components/Icon";
import Link from "../components/Link";
import MathText from "../text/MathText";
import { readable } from "./desk";
import type { Entry } from "./entries";
import { findSections } from "./filters";
import { s } from "./strings";

export default function Hits(props: {
    entry: Entry;
    query: string;
    most: number;
}) {
    const hits = createMemo(() =>
        props.query.trim() && readable(props.entry)
            ? findSections(props.entry.paper?.sections ?? [], props.query)
                  .filter((section) => section.seq !== null)
                  .slice(0, props.most)
            : [],
    );
    return (
        <Show when={hits().length}>
            <span class="lib-hits" role="group" aria-label={s.inSection}>
                <For each={hits()}>
                    {(section) => (
                        <Link
                            to={{
                                page: "reader",
                                taskId: props.entry.task.task_id,
                                seq: section.seq ?? undefined,
                            }}
                            tabindex={-1}
                            title={section.original}
                            stopPropagation
                        >
                            <Icon name="search" size={11} />
                            <span>
                                <MathText
                                    text={section.title || section.original}
                                />
                            </span>
                        </Link>
                    )}
                </For>
            </span>
        </Show>
    );
}
