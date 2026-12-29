// 列表视图里的一篇：中文题目为主，英文原题次之，右边是分组、年月、页数与状态。

import { createMemo, Show } from "solid-js";
import Icon from "../components/Icon";
import PaperFace from "../paper/PaperFace";
import { tidySpaces } from "../text/typeset";
import { cardOf } from "./card";
import type { ItemProps } from "./CoverItem";
import { originalOf, publishedOf, stateOf, titleOf } from "./entries";
import Hits from "./Hits";
import { alertOf, readingOf, readPercent } from "./note";
import { stepOf, troubleOf } from "./progress";
import { isKept } from "./saved";
import { groupOf } from "./shelf";
import { s } from "./strings";
import { Offer } from "./Suggestion";

export default function RowItem(props: ItemProps) {
    const title = createMemo(() => titleOf(props.entry));
    const state = createMemo(() => stateOf(props.entry));
    const group = () => groupOf(props.entry.paper?.group_id);
    const kept = () => isKept(props.entry);
    return (
        <>
            <PaperFace paper={cardOf(props.entry)} />
            <span class="lib-row-text">
                <strong>{tidySpaces(title())}</strong>
                <Show when={originalOf(props.entry)}>
                    {(original) => <span lang="en">{original()}</span>}
                </Show>
                <Hits entry={props.entry} query={props.query} most={3} />
            </span>
            <Show when={!props.offer} fallback={<Offer entry={props.entry} />}>
                <span class="lib-row-group" title={group()?.name}>
                    <Show when={group()}>
                        {(at) => (
                            <>
                                <i
                                    class="lib-dot hued"
                                    style={{ "--hue": at().hue }}
                                />
                                <span>{at().name}</span>
                            </>
                        )}
                    </Show>
                </span>
            </Show>
            <span class="lib-row-date">
                {publishedOf(props.entry.task).replace("-", ".")}
            </span>
            <span class="lib-row-pages">
                <Show when={props.entry.paper?.pages}>
                    {(pages) => s.pages(pages())}
                </Show>
            </span>
            <span
                class="lib-row-state"
                data-state={
                    troubleOf(props.entry.task)?.calm ? "stopped" : state()
                }
                title={
                    state() === "active"
                        ? stepOf(props.entry.task)
                        : readingOf(props.entry)
                }
            >
                {alertOf(props.entry)}
                <Show when={state() === "reading"}>
                    <span class="lib-thread">
                        <i style={{ width: `${readPercent(props.entry)}%` }} />
                    </span>
                </Show>
                <Show when={state() === "finished"}>
                    <Icon name="check" size={14} />
                </Show>
            </span>
            <span class="lib-row-tools">
                <button
                    type="button"
                    data-keep
                    tabindex={-1}
                    classList={{ on: kept() }}
                    aria-pressed={kept()}
                    aria-label={s.tags.saved}
                    title={`${s.tags.saved} S`}
                >
                    <Icon
                        name="bookmark"
                        size={15}
                        weight={kept() ? "fill" : "regular"}
                    />
                </button>
                <button
                    type="button"
                    data-menu
                    tabindex={-1}
                    aria-label={s.actions(title())}
                >
                    <Icon name="moreHorizontal" size={16} />
                </button>
            </span>
        </>
    );
}
