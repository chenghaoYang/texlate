// 信息栏、列表与图例共用的小件：种类符号、方向色块、论文行。

import { Show, type JSX } from "solid-js";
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

/** 一行论文：指到时在地图上亮起，点击由调用方决定，可以拖走 */
export function PaperRow(props: {
    paper: Paper;
    hue: number;
    model: Model;
    /** 缺省写作者与年份 */
    note?: JSX.Element;
    onPick(paper: Paper): void;
}) {
    return (
        <button
            type="button"
            class="atlas-row"
            draggable="true"
            onDragStart={(e) => dragPapers(e, [props.paper.card])}
            onPointerEnter={() => props.model.setHover(props.paper)}
            onPointerLeave={() => props.model.setHover(undefined)}
            onClick={() => props.onPick(props.paper)}
        >
            <Mark kind={props.paper.kind} hue={props.hue} />
            <span>
                <b>
                    <Title text={props.paper.title} />
                </b>
                <Show when={props.note ?? byline(props.paper.card)}>
                    {(note) => <small>{note()}</small>}
                </Show>
            </span>
        </button>
    );
}
