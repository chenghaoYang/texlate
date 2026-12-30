// 信息栏、列表与图例共用的小件：种类符号、方向色块、论文行。

import { onCleanup, Show } from "solid-js";
import Title from "../../ui/Title";
import { byline, dragPapers } from "../papers";
import type { Kind, Paper } from "./chart";
import type { Model } from "./model";

/** 论文的种类，与地图上的点同形：实心、粗圈、细圈 */
export const Mark = (props: { kind: Kind; hue?: number }) => (
    <i
        class={`atlas-mark is-${props.kind}`}
        classList={{ hued: props.hue !== undefined }}
        style={{ "--hue": props.hue }}
        aria-hidden="true"
    />
);

/** 方向的颜色 */
export const Swatch = (props: { hue: number }) => (
    <i
        class="atlas-swatch hued"
        style={{ "--hue": props.hue }}
        aria-hidden="true"
    />
);

/** 题目下面的小字，缺省写作者与年份。地图上写的名字题目里没有时，写在最前面 */
export const beneath = ({ alias, card }: Paper, note = byline(card)): string =>
    [alias, note].filter(Boolean).join(" · ");

/** 一行论文：指到时在地图上亮起，点击由调用方决定，可以拖走 */
export function PaperRow(props: {
    paper: Paper;
    hue: number;
    model: Model;
    note?: string;
    onPick(paper: Paper): void;
}) {
    let pointed = false;
    const point = (on: boolean) => {
        if (on === pointed) return;
        pointed = on;
        props.model.setHover(on ? props.paper : undefined);
    };
    // 点下去以后这一行往往就没了，收不到指针离开
    onCleanup(() => point(false));
    return (
        <button
            type="button"
            class="atlas-row"
            draggable="true"
            onDragStart={(e) => dragPapers(e, [props.paper.card])}
            onPointerEnter={() => point(true)}
            onPointerLeave={() => point(false)}
            onClick={() => props.onPick(props.paper)}
        >
            <Mark kind={props.paper.kind} hue={props.hue} />
            <span>
                <b>
                    <Title text={props.paper.title} />
                </b>
                <Show when={beneath(props.paper, props.note)}>
                    {(text) => <small>{text()}</small>}
                </Show>
            </span>
        </button>
    );
}
