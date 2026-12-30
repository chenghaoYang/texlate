// 封面视图里的一篇：真实首页当封面，还没收进来的用剪纸；下面是很细的进度、题目和
// 一行说明。

import { createMemo, Show } from "solid-js";
import Icon from "../components/Icon";
import PaperFace from "../paper/PaperFace";
import Title from "../ui/Title";
import { cardOf } from "./card";
import { stateOf, titleOf, type Item } from "./entries";
import Hits from "./Hits";
import { noteOf, readPercent } from "./note";
import { troubleOf } from "./progress";
import ProofSheet from "./ProofSheet";
import { hueOf } from "./shelf";
import { s } from "./strings";
import { Offer } from "./Suggestion";

export interface ItemProps {
    item: Item;
    query: string;
    /** 待确认页里每篇跟着自己的分组建议 */
    offer: boolean;
}

export default function CoverItem(props: ItemProps) {
    const title = createMemo(() => titleOf(props.item));
    const state = createMemo(() => stateOf(props.item));
    const hue = () => hueOf(props.item.paper?.group_id);
    const wrong = () =>
        state() === "failed" && !troubleOf(props.item.task!)?.calm;
    return (
        <>
            <span
                class="lib-cover-art"
                data-editions={
                    (props.item.editions?.length ?? 1) > 1 ? "" : undefined
                }
            >
                <Show
                    when={state() === "active" && props.item.task}
                    fallback={<PaperFace paper={cardOf(props.item)} />}
                >
                    {(task) => <ProofSheet task={task()} title={title()} />}
                </Show>
            </span>
            <span class="lib-thread" aria-hidden="true">
                <Show when={state() === "reading"}>
                    <i style={{ width: `${readPercent(props.item)}%` }} />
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
                <span>{noteOf(props.item)}</span>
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
            <Show when={props.item.task && props.item}>
                {(entry) => (
                    <>
                        <Show when={props.offer}>
                            <Offer entry={entry()} />
                        </Show>
                        <Hits entry={entry()} query={props.query} most={2} />
                    </>
                )}
            </Show>
        </>
    );
}
