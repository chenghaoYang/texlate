// 封面视图里的一篇：真实首页当封面，下面是很细的进度、题目和一行说明。

import { createMemo, Show } from "solid-js";
import Icon from "../components/Icon";
import PaperFace from "../paper/PaperFace";
import Title from "../ui/Title";
import { cardOf } from "./card";
import { stateOf, titleOf, type Entry } from "./entries";
import Hits from "./Hits";
import { noteOf, readPercent } from "./note";
import { troubleOf } from "./progress";
import ProofSheet from "./ProofSheet";
import { hueOf } from "./shelf";
import { s } from "./strings";
import { Offer } from "./Suggestion";

export interface ItemProps {
    entry: Entry;
    query: string;
    /** 待确认页里每篇跟着自己的分组建议 */
    offer: boolean;
}

export default function CoverItem(props: ItemProps) {
    const title = createMemo(() => titleOf(props.entry));
    const state = createMemo(() => stateOf(props.entry));
    const hue = () => hueOf(props.entry.paper?.group_id);
    const wrong = () =>
        state() === "failed" && !troubleOf(props.entry.task)?.calm;
    return (
        <>
            <span
                class="lib-cover-art"
                data-editions={props.entry.editions.length > 1 ? "" : undefined}
            >
                <Show
                    when={state() === "active"}
                    fallback={<PaperFace paper={cardOf(props.entry)} />}
                >
                    <ProofSheet task={props.entry.task} title={title()} />
                </Show>
            </span>
            <span class="lib-thread" aria-hidden="true">
                <Show when={state() === "reading"}>
                    <i style={{ width: `${readPercent(props.entry)}%` }} />
                </Show>
            </span>
            <strong class="lib-cover-title">
                <Title text={title()} />
            </strong>
            <span class="lib-cover-note">
                <Show when={hue() !== undefined}>
                    <i class="lib-dot hued" style={{ "--hue": hue() }} />
                </Show>
                <Show when={wrong()}>
                    <Icon name="warning" size={12} class="lib-wrong" />
                </Show>
                <Show when={state() === "finished"}>
                    <Icon name="check" size={12} />
                </Show>
                <span>{noteOf(props.entry)}</span>
                <button
                    type="button"
                    class="lib-more"
                    data-menu
                    tabindex={-1}
                    aria-label={s.actions(title())}
                >
                    <Icon name="moreHorizontal" size={16} />
                </button>
            </span>
            <Show when={props.offer}>
                <Offer entry={props.entry} />
            </Show>
            <Hits entry={props.entry} query={props.query} most={2} />
        </>
    );
}
