// PaperLockup —— 论文条目：封面、标题、一行说明与动作键。榜单、书架、回答里的
// 论文清单与星图详情共用，点条目打开，点动作键保存或进入阅读。

import { Show, type JSX } from "solid-js";
import type { PaperCard } from "../api/client";
import { currentLang } from "../i18n";
import { pick } from "../i18n/pick";
import Icon from "../components/Icon";
import {
    byline,
    isSaved,
    openPaper,
    peekPaper,
    titleOf,
    toggleSaved,
} from "../explore/papers";
import Title from "../ui/Title";
import PaperFace from "./PaperFace";

const s = pick(
    { read: "阅读", save: "稍后读", saved: "已保存" },
    { read: "Read", save: "Save", saved: "Saved" },
);

export default function PaperLockup(props: {
    paper: PaperCard;
    /** 说明行；缺省为一句话概括，其次作者与年份 */
    note?: JSX.Element;
    rank?: number;
    size?: "s" | "m" | "l";
    class?: string;
}) {
    let root!: HTMLElement;
    const zh = currentLang() === "zh";
    const act = (e: MouseEvent) => {
        e.stopPropagation();
        if (props.paper.task_id) openPaper(props.paper, root);
        else void toggleSaved(props.paper);
    };
    return (
        <article
            ref={(el) => (root = el)}
            class={`paper-lockup size-${props.size ?? "m"} ${props.class ?? ""}`}
        >
            <Show when={props.rank !== undefined}>
                <span class="paper-rank">{props.rank}</span>
            </Show>
            <button
                type="button"
                class="paper-lockup-main"
                onClick={() => openPaper(props.paper, root)}
                onKeyDown={(e) => {
                    // 空格速览，与访达一致
                    if (e.key !== " ") return;
                    e.preventDefault();
                    peekPaper(props.paper, root);
                }}
            >
                <PaperFace paper={props.paper} />
                <span class="paper-lockup-text">
                    <strong>
                        <Title text={titleOf(props.paper, zh)} />
                    </strong>
                    <span>
                        {props.note ??
                            (props.paper.summary || byline(props.paper))}
                    </span>
                </span>
            </button>
            <button
                type="button"
                class="ui-pill"
                classList={{ on: isSaved(props.paper) }}
                aria-pressed={
                    props.paper.task_id ? undefined : isSaved(props.paper)
                }
                onClick={act}
            >
                <Show
                    when={!props.paper.task_id && isSaved(props.paper)}
                    fallback={props.paper.task_id ? s.read : s.save}
                >
                    <Icon name="bookmark" size={13} />
                    {s.saved}
                </Show>
            </button>
        </article>
    );
}
