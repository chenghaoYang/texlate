// PaperArt —— 由论文内容决定的封面图案。同样的参数总是画出同一张。

import type { Art } from "../api/client";

export default function PaperArt(props: { art: Art; class?: string }) {
    return (
        <div
            class={`paper-art motif-${props.art.motif} ${props.class ?? ""}`}
            style={{ "--art-hue": props.art.hue }}
            aria-hidden="true"
        />
    );
}
