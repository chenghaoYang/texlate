// PaperFace —— 论文的「脸」：有首页图用首页，没有就剪一张封面，题目印在上半张。

import { createSignal, Show } from "solid-js";
import type { PaperCard } from "../api/client";
import PaperArt from "../art/PaperArt";
import { paperPalette } from "../art/paper";
import { interfaceScheme } from "../theme/preferences";

/** 比这更窄时题目印上去也认不出，整张都留给图案 */
const LEGIBLE = 72;
const PLATE = 0.46;

/** 题目越长字越小，单位是封面宽度的百分之一 */
const titleSize = (title: string) =>
    title.length > 88 ? 7.4 : title.length > 44 ? 8.2 : 10.4;

export default function PaperFace(props: { paper: PaperCard; class?: string }) {
    const [broken, setBroken] = createSignal("");
    const image = () =>
        props.paper.image && props.paper.image !== broken()
            ? props.paper.image
            : "";
    return (
        <span class={`paper-face ${props.class ?? ""}`} aria-hidden="true">
            <Show
                when={image()}
                fallback={
                    <>
                        <PaperArt
                            art={props.paper.art}
                            plate={(width) => (width < LEGIBLE ? 0 : PLATE)}
                            plateAt="top"
                        />
                        <b
                            class="paper-face-title"
                            lang="en"
                            style={{
                                color: paperPalette(
                                    props.paper.art.hue,
                                    interfaceScheme(),
                                ).ink,
                                "font-size": `max(7px, ${titleSize(props.paper.title)}cqi)`,
                            }}
                        >
                            {props.paper.title}
                        </b>
                    </>
                }
            >
                {(src) => (
                    <img
                        src={src()}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        draggable={false}
                        referrerpolicy="no-referrer"
                        onError={() => setBroken(src())}
                    />
                )}
            </Show>
        </span>
    );
}
