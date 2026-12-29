// 译到哪里：一页一道细线，译好多少就填多高，章与章之间空一点。
// 点一下、拖动或按方向键翻到别的页，看原文与译文；平时跟着进度走。

import { createMemo, Index, onMount, Show } from "solid-js";
import Icon from "../components/Icon";
import { sectionAt, type ProofView } from "./proof";
import { s } from "./strings";

export default function PageStrip(props: {
    view: ProofView;
    /** 一出现就接方向键 */
    focus?: boolean;
    onEnlarge?: () => void;
}) {
    let track!: HTMLDivElement;
    onMount(() => props.focus && track.focus());
    const proof = () => props.view.proof();
    const page = () => proof()?.page ?? 0;
    const section = () => {
        const now = proof();
        return now ? sectionAt(now, now.page) : "";
    };
    const starts = createMemo(
        () => new Set(proof()?.sections.map((item) => item.page) ?? []),
    );

    const reach = (e: PointerEvent) => {
        const { left, width } = track.getBoundingClientRect();
        const count = proof()?.pages.length ?? 0;
        props.view.turnTo(Math.floor(((e.clientX - left) / width) * count));
    };
    const onKeyDown = (e: KeyboardEvent) => {
        const last = (proof()?.pages.length ?? 1) - 1;
        const to = {
            ArrowLeft: page() - 1,
            ArrowDown: page() - 1,
            ArrowRight: page() + 1,
            ArrowUp: page() + 1,
            Home: 0,
            End: last,
        }[e.key];
        if (to === undefined) return;
        e.preventDefault();
        props.view.turnTo(to);
    };
    return (
        <div class="home-strip">
            <div
                ref={(el) => (track = el)}
                class="home-strip-track"
                role="slider"
                tabindex="0"
                aria-label={s.pages}
                aria-valuemin={1}
                aria-valuemax={proof()?.pages.length}
                aria-valuenow={page() + 1}
                aria-valuetext={section() || undefined}
                onKeyDown={onKeyDown}
                onPointerDown={(e) => {
                    if (e.button) return;
                    track.setPointerCapture(e.pointerId);
                    reach(e);
                }}
                onPointerMove={(e) =>
                    track.hasPointerCapture(e.pointerId) && reach(e)
                }
            >
                <Index each={proof()?.pages}>
                    {(share, index) => (
                        <i
                            classList={{
                                on: index === page(),
                                first: index > 0 && starts().has(index),
                            }}
                        >
                            <i style={{ transform: `scaleY(${share()})` }} />
                        </i>
                    )}
                </Index>
            </div>
            <p>
                <span>{section() || s.front}</span>
                <small>{`${page() + 1} / ${proof()?.pages.length ?? 1}`}</small>
                <Show when={!props.view.following()}>
                    <button
                        type="button"
                        class="ui-link"
                        onClick={() => props.view.follow()}
                    >
                        {s.follow}
                    </button>
                </Show>
                <Show when={props.onEnlarge}>
                    <button
                        type="button"
                        class="ui-icon"
                        aria-label={s.enlarge}
                        title={s.enlarge}
                        onClick={() => props.onEnlarge?.()}
                    >
                        <Icon name="expand" size={15} />
                    </button>
                </Show>
            </p>
        </div>
    );
}
