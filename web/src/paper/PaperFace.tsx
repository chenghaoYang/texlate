// PaperFace —— 论文的「脸」：有首页图用首页，没有就按题目排一张素封面。

import { createSignal, Show } from "solid-js";
import type { PaperCard } from "../api/client";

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
                    <span class="paper-face-type">
                        <b>{props.paper.title}</b>
                        <i>{props.paper.arxiv_id || props.paper.published}</i>
                    </span>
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
