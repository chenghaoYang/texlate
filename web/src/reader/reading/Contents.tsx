// 章节目录与进度。页边够宽时是一列安静的文字；不够宽时收成几条短线，指上去再展开。

import { createMemo, For, Show } from "solid-js";

import Title from "../../ui/Title";
import type { Entry } from "./page";
import type { Lang } from "./inline";
import { rd } from "./strings";

export default function Contents(props: {
    entries: readonly Entry[];
    lang: Lang;
    /** 正在读的那一节 */
    current: string;
    /** 正文读到的比例，0 到 1；读到附录之后为 1 */
    progress: number;
    /** 页边放得下文字 */
    roomy: boolean;
    onPick(id: string): void;
}) {
    const at = createMemo(() =>
        Math.max(
            props.entries.findIndex(({ id }) => id === props.current),
            0,
        ),
    );
    /** 正在读的那一章：往回找到最近的一级标题 */
    const chapter = createMemo(() =>
        props.entries.findLastIndex(
            ({ level }, index) => index <= at() && level === 1,
        ),
    );
    /** 二级标题只列正在读的那一章；附录在读到之前只写一行 */
    const shown = createMemo(() => {
        const reading = props.entries[chapter()];
        let within = -1;
        return props.entries.filter((entry, index) => {
            if (entry.level === 1) within = index;
            if (entry.level > 1) return within === chapter();
            if (!entry.appendix || reading?.appendix) return true;
            return !props.entries[index - 1]?.appendix;
        });
    });
    const label = (entry: Entry) =>
        entry.appendix && !props.entries[chapter()]?.appendix
            ? rd.appendix
            : entry[props.lang];
    const chapters = createMemo(() =>
        props.entries.filter(({ level }) => level === 1),
    );

    return (
        <nav
            class="read-toc"
            classList={{ roomy: props.roomy }}
            aria-label={rd.contents}
        >
            <Show when={!props.roomy}>
                <div class="read-ticks" aria-hidden="true">
                    <For each={chapters()}>
                        {(entry) => (
                            <i
                                classList={{
                                    on:
                                        entry.id ===
                                        props.entries[chapter()]?.id,
                                }}
                            />
                        )}
                    </For>
                </div>
            </Show>
            <div class="read-toc-list">
                <ol>
                    <For each={shown()}>
                        {(entry) => (
                            <li data-level={entry.level}>
                                <button
                                    type="button"
                                    aria-current={
                                        entry.id === props.current
                                            ? "location"
                                            : undefined
                                    }
                                    onClick={() => props.onPick(entry.id)}
                                >
                                    <Show when={entry.number}>
                                        <span class="read-toc-no">
                                            {entry.number}
                                        </span>
                                    </Show>
                                    <Title text={label(entry)} />
                                </button>
                            </li>
                        )}
                    </For>
                </ol>
                <p class="read-progress">
                    {rd.progress(Math.round(props.progress * 100))}
                </p>
            </div>
        </nav>
    );
}
