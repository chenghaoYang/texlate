// 列表视图里的一篇：中文题目为主，英文原题次之，右边是分组、年月、页数与状态。

import { createMemo, Show } from "solid-js";
import Icon from "../components/Icon";
import PaperFace from "../paper/PaperFace";
import { tidySpaces } from "../text/typeset";
import { cardOf } from "./card";
import type { ItemProps } from "./CoverItem";
import { monthOf, originalOf, stateOf, titleOf } from "./entries";
import Hits from "./Hits";
import { alertOf, readingOf, readPercent } from "./note";
import { stepOf, troubleOf } from "./progress";
import { isKept } from "./saved";
import { groupOf } from "./shelf";
import { s } from "./strings";
import { Offer } from "./Suggestion";

export default function RowItem(props: ItemProps) {
    const title = createMemo(() => titleOf(props.item));
    const state = createMemo(() => stateOf(props.item));
    const group = () => groupOf(props.item.paper?.group_id);
    const kept = () => isKept(props.item);
    /** 收进来的才搜得到章节，也才有分组建议 */
    const entry = () => props.item.task && props.item;
    return (
        <>
            <PaperFace paper={cardOf(props.item)} />
            <span class="lib-row-text">
                <strong>{tidySpaces(title())}</strong>
                <Show when={originalOf(props.item)}>
                    {(original) => <span lang="en">{original()}</span>}
                </Show>
                <Show when={entry()}>
                    {(entry) => (
                        <Hits entry={entry()} query={props.query} most={3} />
                    )}
                </Show>
            </span>
            <Show
                when={props.offer && entry()}
                fallback={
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
                }
            >
                {(entry) => <Offer entry={entry()} />}
            </Show>
            <span class="lib-row-date">
                {monthOf(props.item).replace("-", ".")}
            </span>
            <span class="lib-row-pages">
                <Show when={props.item.paper?.pages}>
                    {(pages) => s.pages(pages())}
                </Show>
            </span>
            <span
                class="lib-row-state"
                data-state={
                    state() === "failed" && troubleOf(props.item.task!)?.calm
                        ? "stopped"
                        : state()
                }
                title={
                    state() === "active"
                        ? stepOf(props.item.task!)
                        : readingOf(props.item)
                }
            >
                {alertOf(props.item)}
                <Show when={state() === "reading"}>
                    <span class="lib-thread">
                        <i style={{ width: `${readPercent(props.item)}%` }} />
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
