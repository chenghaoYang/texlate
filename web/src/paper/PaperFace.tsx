// PaperFace —— 论文的「脸」。收进论文库的用真实首页，一眼认得出是哪篇；还没收进来的
// 用剪纸封面，题目印在上半张。同一个书架里，哪些是自己的因此看得出来。

import { createEffect, createSignal, on, Show } from "solid-js";
import type { PaperCard } from "../api/client";
import { reachable } from "../api/reach";
import { toneOf } from "../art/look";
import PaperArt from "../art/PaperArt";
import { paperPalette } from "../art/paper";
import { titleOf } from "../explore/papers";
import { interfaceScheme } from "../theme/preferences";

/** 比这更窄时题目印上去也认不出，整张都留给图案 */
const LEGIBLE = 72;
const PLATE = 0.46;

/** 题目占的宽度，与每个字母平均多宽（字号的倍数），单位是封面宽度的百分之一 */
const LINE = 82;
const LETTER = 0.76;

/** 题目越长字越小，最长的词也要在一行里放得下 */
function titleSize(title: string): number {
    const size = title.length > 88 ? 7.4 : title.length > 44 ? 8.2 : 10.4;
    const longest = Math.max(
        ...title.split(/[\s-]+/).map((word) => word.length),
    );
    return Math.min(size, LINE / (longest * LETTER));
}

/** 这次打开应用后显示过的首页，再遇到时直接出现 */
const seen = new Set<string>();

export default function PaperFace(props: { paper: PaperCard; class?: string }) {
    const [loaded, setLoaded] = createSignal("");
    const [broken, setBroken] = createSignal("");
    // 断开时没取到的，恢复后再取
    createEffect(on(reachable, (up) => up && setBroken("")));
    const page = () => {
        const { task_id, image } = props.paper;
        return task_id && image !== broken() ? image : "";
    };
    const title = () => titleOf(props.paper, false);
    const tone = () => toneOf(props.paper.art);
    const palette = () =>
        paperPalette(
            props.paper.art.hue,
            interfaceScheme(),
            // 首页还在路上时是一张淡彩的纸，不是白板，也不是封面的深色
            page() ? "white" : tone(),
        );
    return (
        <span
            class={`paper-face ${props.class ?? ""}`}
            style={{ background: palette().sheet(1) }}
            aria-hidden="true"
        >
            <Show
                when={page()}
                fallback={
                    <>
                        <PaperArt
                            art={props.paper.art}
                            tone={tone()}
                            plate={(width) => (width < LEGIBLE ? 0 : PLATE)}
                            plateAt="top"
                        />
                        <b
                            class="paper-face-title"
                            lang="en"
                            style={{
                                color: palette().ink,
                                "font-size": `max(7px, ${titleSize(title())}cqi)`,
                            }}
                        >
                            {title()}
                        </b>
                    </>
                }
            >
                {(src) => (
                    <img
                        src={src()}
                        classList={{
                            ready: seen.has(src()) || loaded() === src(),
                        }}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        draggable={false}
                        onLoad={() => {
                            seen.add(src());
                            setLoaded(src());
                        }}
                        onError={() => setBroken(src())}
                    />
                )}
            </Show>
        </span>
    );
}
