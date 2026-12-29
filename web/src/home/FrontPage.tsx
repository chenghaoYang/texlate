// 还没有译稿的论文长什么样：本机的 PDF 是真正的首页，其余的按论文首页的样子排出来，
// 只写查到的内容，不知道的部分是灰条。

import { For, Show } from "solid-js";
import MathText from "../text/MathText";
import type { Face } from "./face";

/** 灰条各占版心多宽 */
const LINES = [1, 0.97, 1, 0.94, 1, 0.98, 0.62, 1, 0.96, 1, 0.99, 0.95, 0.48];

/** share 给出时是译文那一页，按译好的比例一行行印上去 */
export function GreyLines(props: { share?: number }) {
    const inked = (index: number) =>
        Math.max(0, Math.min(1, (props.share ?? 0) * LINES.length - index));
    return (
        <span class="home-lines" aria-hidden="true">
            <For each={LINES}>
                {(width, index) => (
                    <i style={{ width: `${width * 100}%` }}>
                        <i style={{ transform: `scaleX(${inked(index())})` }} />
                    </i>
                )}
            </For>
        </span>
    );
}

/** 印在每篇 arXiv 论文左侧的那一行 */
function stampOf(arxivId: string, { version, category, published }: Face) {
    const day = published.length > 7 ? new Date(`${published}T12:00`) : null;
    return [
        `arXiv:${arxivId}${version && !/v\d+$/.test(arxivId) ? `v${version}` : ""}`,
        category && `[${category}]`,
        day?.toLocaleDateString("en-GB", {
            day: "numeric",
            month: "short",
            year: "numeric",
        }),
    ]
        .filter(Boolean)
        .join("  ");
}

export default function FrontPage(props: {
    face: Face;
    arxivId?: string;
    looking?: boolean;
}) {
    return (
        <Show
            when={props.face.cover}
            fallback={
                <div
                    class="home-front"
                    lang="en"
                    data-looking={props.looking ? "" : undefined}
                >
                    <Show when={props.arxivId}>
                        {(id) => (
                            <span class="home-front-stamp">
                                {stampOf(id(), props.face)}
                            </span>
                        )}
                    </Show>
                    <Show
                        when={props.face.title}
                        fallback={<span class="home-front-blank" />}
                    >
                        <b>
                            <MathText text={props.face.title} />
                        </b>
                    </Show>
                    <Show when={props.face.authors.length}>
                        <span class="home-front-authors">
                            {props.face.authors.slice(0, 12).join(", ")}
                        </span>
                    </Show>
                    <Show when={props.face.abstract} fallback={<GreyLines />}>
                        <strong>Abstract</strong>
                        <p>
                            <MathText text={props.face.abstract} />
                        </p>
                    </Show>
                </div>
            }
        >
            {(cover) => <img src={cover()} alt="" draggable={false} />}
        </Show>
    );
}
