// 列表视图里的一篇：中文题目为主，英文原题次之，右边是分组、年份与状态。

import { createMemo, Show } from "solid-js";
import Icon from "../components/Icon";
import PaperFace from "../paper/PaperFace";
import { t } from "../i18n";
import { tidySpaces } from "../text/typeset";
import { cardOf } from "./card";
import type { ItemProps } from "./CoverItem";
import { originalOf, publishedOf, stateOf, titleOf } from "./entries";
import Hits from "./Hits";
import { readPercent, statusOf } from "./note";
import { isCounted, percentOf, stepOf, troubleOf } from "./progress";
import { isKept } from "./saved";
import { groupOf } from "./shelf";
import { s } from "./strings";
import { Offer } from "./Suggestion";

export default function RowItem(props: ItemProps) {
    const title = createMemo(() => titleOf(props.entry));
    const state = createMemo(() => stateOf(props.entry));
    const group = () => groupOf(props.entry.paper?.group_id);
    const kept = () => isKept(props.entry);
    /** 有真实进度的状态才画细线：读到的比例，或翻译完成的比例 */
    const share = () =>
        state() === "reading"
            ? readPercent(props.entry)
            : isCounted(props.entry.task)
              ? percentOf(props.entry.task)
              : undefined;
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
                {publishedOf(props.entry.task).replace("-", ".") ||
                    t.kind[props.entry.task.kind]}
            </span>
            <span
                class="lib-row-state"
                data-state={
                    troubleOf(props.entry.task)?.calm ? "stopped" : state()
                }
                title={
                    state() === "active" ? stepOf(props.entry.task) : undefined
                }
            >
                <span>{statusOf(props.entry)}</span>
                <Show when={share() !== undefined}>
                    <span class="lib-thread" aria-hidden="true">
                        <i style={{ width: `${share()}%` }} />
                    </span>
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
