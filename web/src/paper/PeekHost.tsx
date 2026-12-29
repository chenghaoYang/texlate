// PeekHost —— 全站唯一的论文速览。挂在应用根部，由 peekPaper() 打开。

import { createResource, For, Show } from "solid-js";
import { api, type PaperCard } from "../api/client";
import { currentLang } from "../i18n";
import { pick } from "../i18n/pick";
import {
    byline,
    closePeek,
    isSaved,
    peek,
    titleOf,
    toggleSaved,
} from "../explore/papers";
import { navigate } from "../router";
import Sheet from "../ui/Sheet";
import Title from "../ui/Title";
import PaperFace from "./PaperFace";
import PaperLockup from "./PaperLockup";

const s = pick(
    {
        translate: "翻译并收入论文库",
        read: "继续阅读",
        save: "稍后读",
        saved: "已保存",
        ask: "问问这篇论文",
        related: "和你读过的论文",
        why: "为什么推荐",
    },
    {
        translate: "Translate and add to library",
        read: "Continue reading",
        save: "Save for later",
        saved: "Saved",
        ask: "Ask about this paper",
        related: "Next to papers you know",
        why: "Why it’s here",
    },
);

function Body(props: { paper: PaperCard }) {
    const zh = currentLang() === "zh";
    const [detail] = createResource(
        () => props.paper.key,
        (key) => api.paperDetail(key).catch(() => undefined),
    );
    const paper = () => detail.latest?.paper ?? props.paper;
    const go = (to: Parameters<typeof navigate>[0]) => {
        closePeek();
        navigate(to);
    };
    return (
        <div class="peek">
            <header>
                <PaperFace paper={paper()} />
                <div>
                    <h1>
                        <Title text={titleOf(paper(), zh)} />
                    </h1>
                    <Show when={zh && paper().title_zh}>
                        <p lang="en">{paper().title}</p>
                    </Show>
                    <p>{byline(paper())}</p>
                    <div class="peek-actions">
                        <button
                            type="button"
                            class="btn-primary"
                            onClick={() =>
                                go(
                                    paper().task_id
                                        ? {
                                              page: "reader",
                                              taskId: paper().task_id,
                                          }
                                        : {
                                              page: "home",
                                              arxivId: paper().arxiv_id,
                                          },
                                )
                            }
                        >
                            {paper().task_id ? s.read : s.translate}
                        </button>
                        <Show when={!paper().task_id}>
                            <button
                                type="button"
                                class="btn-ghost"
                                aria-pressed={isSaved(paper())}
                                onClick={() => void toggleSaved(paper())}
                            >
                                {isSaved(paper()) ? s.saved : s.save}
                            </button>
                        </Show>
                        <button
                            type="button"
                            class="btn-ghost"
                            onClick={() =>
                                go({ page: "ask", scope: [paper().key] })
                            }
                        >
                            {s.ask}
                        </button>
                    </div>
                </div>
            </header>
            <Show when={paper().summary}>
                <p class="peek-summary">{paper().summary}</p>
            </Show>
            <Show when={props.paper.reasons.length}>
                <section>
                    <h2>{s.why}</h2>
                    <ul>
                        <For each={props.paper.reasons}>
                            {(reason) => <li>{reason.text}</li>}
                        </For>
                    </ul>
                </section>
            </Show>
            <Show when={paper().abstract}>
                <p class="peek-abstract">{paper().abstract}</p>
            </Show>
            <Show when={detail.latest?.related.length}>
                <section>
                    <h2>{s.related}</h2>
                    <For each={detail.latest?.related}>
                        {(item) => (
                            <PaperLockup
                                paper={item.paper}
                                note={item.reason.text}
                                size="s"
                            />
                        )}
                    </For>
                </section>
            </Show>
        </div>
    );
}

export default function PeekHost() {
    return (
        <Sheet
            open={!!peek()}
            onClose={closePeek}
            origin={() => peek()?.origin}
            label={peek()?.paper.title ?? ""}
            size="card"
        >
            <Show when={peek()} keyed>
                {(item) => <Body paper={item.paper} />}
            </Show>
        </Sheet>
    );
}
