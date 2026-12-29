// PaperLockup —— 论文条目：封面、标题、一行说明与动作键。书架、榜单、回答里的论文清单
// 与速览共用。点条目打开，空格速览，右键有全部动作，也可以拖到分组和提问框里。

import { onMount, Show, type JSX } from "solid-js";
import type { PaperCard } from "../api/client";
import {
    byline,
    dragPapers,
    openPaper,
    peekPaper,
    readableTask,
    shortOf,
    titleOf,
} from "../explore/papers";
import { currentLang } from "../i18n";
import { contextMenu } from "../ui/menu";
import Title from "../ui/Title";
import { paperMenu } from "./menu";
import PaperFace from "./PaperFace";
import { OpenKey, SaveKey } from "./PaperKeys";
import { enroll, stepFrom } from "./roam";

export default function PaperLockup(props: {
    paper: PaperCard;
    /** 说明行；缺省为一句话概括，其次作者与年份 */
    note?: JSX.Element;
    /** 说明行另有用处时，在它上面单独写一行论文做了什么 */
    gist?: string;
    rank?: number;
    /** cover 是竖排的大封面，不带动作键 */
    size?: "s" | "m" | "l" | "cover";
    /** 封面大到上面印的题目读得清，下面就只写简称 */
    brief?: boolean;
    /** 末尾放什么；缺省是一个动作键 */
    end?: JSX.Element;
    class?: string;
}) {
    let root!: HTMLElement;
    let stop!: HTMLButtonElement;
    const zh = currentLang() === "zh";
    const title = () => titleOf(props.paper, zh);
    const open = () => openPaper(props.paper, root, stepFrom(root));
    onMount(() => enroll(stop, () => props.paper));
    return (
        <article
            ref={(el) => (root = el)}
            class={`paper-lockup size-${props.size ?? "m"} ${props.class ?? ""}`}
            draggable={true}
            onDragStart={(e) => dragPapers(e, [props.paper])}
            onContextMenu={contextMenu(() => paperMenu(props.paper, root))}
        >
            <Show when={props.rank !== undefined}>
                <span class="paper-rank">{props.rank}</span>
            </Show>
            <PaperFace paper={props.paper} />
            <div class="paper-lockup-text">
                <button
                    ref={(el) => (stop = el)}
                    type="button"
                    class="paper-lockup-open"
                    data-roam
                    aria-label={props.brief ? title() : undefined}
                    onClick={open}
                    onKeyDown={(e) => {
                        // 空格速览，与访达一致
                        if (e.key !== " ") return;
                        e.preventDefault();
                        peekPaper(props.paper, root, stepFrom(root));
                    }}
                >
                    <Title
                        text={props.brief ? shortOf(props.paper, zh) : title()}
                    />
                </button>
                <Show when={props.gist}>
                    {(gist) => (
                        <span class="paper-lockup-gist">
                            <Title text={gist()} />
                        </span>
                    )}
                </Show>
                <span class="paper-lockup-note">
                    {props.note ?? (
                        <Title
                            text={props.paper.summary || byline(props.paper)}
                        />
                    )}
                </span>
            </div>
            <Show
                when={"end" in props}
                fallback={
                    <Show when={props.size !== "cover"}>
                        <Show
                            when={readableTask(props.paper)}
                            fallback={<SaveKey paper={props.paper} />}
                        >
                            <OpenKey paper={props.paper} />
                        </Show>
                    </Show>
                }
            >
                {props.end}
            </Show>
        </article>
    );
}
