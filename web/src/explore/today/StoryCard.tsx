// StoryCard —— 今日的一张大卡：外框、整张可点的按钮，以及印在纸上的字该用什么颜色。

import type { JSX } from "solid-js";
import { Dynamic } from "solid-js/web";
import type { PaperCard, Story } from "../../api/client";
import { matchOf, paperPalette } from "../../art/paper";
import { interfaceScheme } from "../../theme/preferences";
import { contextMenu } from "../../ui/menu";
import { navigate } from "../../router";
import type { Span } from "./arrange";
import { FACES } from "./faces";
import { askLabel, longestWord } from "./names";
import { s } from "./strings";

/** 印在剪纸上的字色。front 是最前一层纸，block 是整面色纸，floor 是最深处 */
export function printed(
    hue: number,
    scheme = interfaceScheme(),
): JSX.CSSProperties {
    const paper = paperPalette(hue, scheme);
    const other = paperPalette(matchOf(hue).partner, scheme);
    // 夜里最深处反而最亮，要印深色字
    const floor =
        scheme === "light" ? paper.blockInk : paperPalette(hue, "light").ink;
    return {
        "--print": paper.ink,
        "--print-soft": paper.inkSoft,
        "--print-block": paper.blockInk,
        "--print-block-soft": paper.blockInkSoft,
        "--print-floor": floor,
        "--print-ground": paper.sheet(1),
        "--print-mid": paper.sheet(0.5),
        "--print-cord": paper.sheet(0.3),
        "--print-other": other.ink,
        "--print-other-soft": other.inkSoft,
    };
}

export default function StoryCard(props: {
    story: Story;
    papers: PaperCard[];
    span: Span;
    onOpen(): void;
}) {
    return (
        <article
            class={`story story-${props.story.format} ${props.span}`}
            data-story={props.story.id}
            data-stage
            style={{
                ...printed(props.story.art.hue),
                "--long": longestWord(props.story.title),
            }}
            onContextMenu={contextMenu(() => [
                {
                    label: s.openStory,
                    icon: "bookOpen",
                    keys: "↩",
                    run: props.onOpen,
                },
                {
                    label: askLabel(props.story, props.papers),
                    icon: "ask",
                    run: () =>
                        navigate({
                            page: "ask",
                            question: props.story.title,
                            scope: props.story.papers,
                        }),
                },
            ])}
        >
            <button
                type="button"
                class="story-open"
                data-roam
                aria-label={s.open(props.story.title)}
                onClick={() => props.onOpen()}
            />
            <Dynamic
                component={FACES[props.story.format]}
                story={props.story}
                papers={props.papers}
                span={props.span}
            />
        </article>
    );
}
