// 这是哪一篇：题目、英文原题，再一行编号、发表月份和分组。标题的悬停卡和译文信息的开头都是它。

import { Show } from "solid-js";
import type { Entry } from "../../library/entries";
import { originalOf, publishedOf } from "../../library/entries";
import { groupOf } from "../../library/shelf";
import { month } from "../../library/strings";
import Title from "../../ui/Title";

export interface AboutProps {
    entry: Entry;
    name: string;
}

export function aboutLine({ task, paper }: Entry): string {
    const published = publishedOf(task);
    return [published && month(published), groupOf(paper?.group_id)?.name]
        .filter(Boolean)
        .join(" · ");
}

export default function About(props: AboutProps) {
    const id = () => props.entry.task.arxiv_id;
    return (
        <header class="rd-about">
            <h1>
                <Title text={props.name} clauses />
            </h1>
            <Show when={originalOf(props.entry)}>
                {(title) => <p lang="en">{title()}</p>}
            </Show>
            <Show when={id() || aboutLine(props.entry)}>
                <p class="rd-about-line">
                    <Show when={id()}>
                        <a
                            href={`https://arxiv.org/abs/${id()}`}
                            target="_blank"
                            rel="noopener"
                        >
                            arXiv:{id()}
                        </a>
                    </Show>
                    <span>{aboutLine(props.entry)}</span>
                </p>
            </Show>
        </header>
    );
}
