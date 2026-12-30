// LeadCard —— 一篇论文做成的大卡，版式和封面故事一样。它没有故事页，点开就是速览。

import { onMount } from "solid-js";
import type { PaperCard, Story } from "../../api/client";
import { currentLang } from "../../i18n";
import { gistOf } from "../../paper/gist";
import { paperMenu } from "../../paper/menu";
import { enroll, stepFrom } from "../../paper/roam";
import { contextMenu } from "../../ui/menu";
import { dragPapers, openPaper, peekPaper, titleOf } from "../papers";
import type { Span } from "./arrange";
import { CoverFace } from "./faces";
import { longestWord } from "./names";
import { printed } from "./StoryCard";

const zh = currentLang() === "zh";

const storyOf = (paper: PaperCard): Story => ({
    id: paper.key,
    format: "cover",
    kicker: paper.reasons[0]?.text ?? "",
    title: titleOf(paper, zh),
    dek: gistOf(paper).lead,
    minutes: 0,
    art: paper.art,
    papers: [paper.key],
    blocks: [],
    values: [],
    beside: null,
    by: "local",
});

export default function LeadCard(props: { paper: PaperCard; span: Span }) {
    let root!: HTMLElement;
    let stop!: HTMLButtonElement;
    const story = () => storyOf(props.paper);
    onMount(() => enroll(stop, () => props.paper));
    return (
        <article
            ref={(el) => (root = el)}
            class={`story story-cover ${props.span}`}
            data-stage
            draggable={true}
            style={{
                ...printed(props.paper.art.hue),
                "--long": longestWord(story().title),
            }}
            onDragStart={(e) => dragPapers(e, [props.paper])}
            onContextMenu={contextMenu(() => paperMenu(props.paper, root))}
        >
            <button
                ref={(el) => (stop = el)}
                type="button"
                class="story-open"
                data-roam
                aria-label={story().title}
                onClick={() => openPaper(props.paper, root, stepFrom(root))}
                onKeyDown={(e) => {
                    if (e.key !== " ") return;
                    e.preventDefault();
                    peekPaper(props.paper, root, stepFrom(root));
                }}
            />
            <CoverFace
                story={story()}
                papers={[props.paper]}
                span={props.span}
            />
        </article>
    );
}
