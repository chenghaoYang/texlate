// 提问首页，像一张干净的桌子：一句话、一个大输入框、摊在手边的几篇论文，
// 再往下是可以问的问题和最近问过的。

import { For, Show, type JSX } from "solid-js";
import type { AskSuggestion, PaperCard } from "../../api/client";
import { currentLang } from "../../i18n";
import { flyFrom, SNAPPY } from "../../motion/spring";
import PaperFace from "../../paper/PaperFace";
import PageHeader from "../../ui/PageHeader";
import { dragPapers, titleOf } from "../papers";
import {
    addPapers,
    dropPaper,
    isPicked,
    papers,
    setPapers,
    web,
} from "./draft";
import { Threads } from "./History";
import Question from "./Question";
import type { Session } from "./session";
import { s } from "./strings";

/** 桌上摆几篇、首页列几条 */
const DESK = 7;
const RECENT = 5;

/** 摊在手边的几篇：点一张就只问它，也能拖进输入框 */
function Desk(props: { papers: readonly PaperCard[] }) {
    const zh = currentLang() === "zh";
    const toggle = (paper: PaperCard, face: Element) => {
        if (isPicked(paper)) {
            dropPaper(paper);
            return;
        }
        const from = face.getBoundingClientRect();
        addPapers([paper]);
        // 从桌上飞进输入框
        const landed = document.querySelector<HTMLElement>(
            ".ask-paper:last-of-type .paper-face",
        );
        if (landed) flyFrom(landed, from, SNAPPY);
    };
    return (
        <section class="ask-desk" aria-label={s.desk}>
            <ul>
                <For each={props.papers}>
                    {(paper) => (
                        <li>
                            <button
                                type="button"
                                aria-pressed={isPicked(paper)}
                                aria-label={titleOf(paper, zh)}
                                title={titleOf(paper, zh)}
                                draggable="true"
                                onDragStart={(e) => dragPapers(e, [paper])}
                                onClick={(e) => toggle(paper, e.currentTarget)}
                            >
                                <PaperFace paper={paper} />
                            </button>
                        </li>
                    )}
                </For>
            </ul>
            <p>{s.desk}</p>
        </section>
    );
}

export default function Home(props: {
    session: Session;
    library: readonly PaperCard[];
    composer: JSX.Element;
    tools: JSX.Element;
    onAsk(question: string): void;
    onHistory(): void;
}) {
    const list = () => props.session.list.data();
    const threads = () => list()?.threads ?? [];
    const ideas = () => list()?.suggestions ?? [];
    const papersOf = (idea: AskSuggestion) =>
        idea.papers.flatMap((key) => list()?.papers[key] ?? []);
    return (
        <>
            <PageHeader
                title={s.greeting}
                note={s.reach({
                    picked: papers().length,
                    library: props.library.length,
                    web: web(),
                })}
                tools={props.tools}
            />
            {/* 提问框换页时会被挪走。外面套一层，拆掉首页时才不会把它一起拆掉 */}
            <div class="ask-seat">{props.composer}</div>
            <Show when={props.library.length > 1}>
                <Desk papers={props.library.slice(0, DESK)} />
            </Show>
            <Show when={ideas().length}>
                <section class="ask-section">
                    <h2>{s.ideas}</h2>
                    <ul class="ask-questions">
                        <For each={ideas()}>
                            {(idea) => (
                                <Question
                                    text={idea.question}
                                    papers={papersOf(idea)}
                                    onAsk={() => {
                                        setPapers(papersOf(idea));
                                        props.onAsk(idea.question);
                                    }}
                                />
                            )}
                        </For>
                    </ul>
                </section>
            </Show>
            <Show when={threads().length}>
                <section class="ask-section">
                    <h2>
                        {s.recent}
                        <Show when={threads().length > RECENT}>
                            <button
                                type="button"
                                class="ui-link"
                                onClick={() => props.onHistory()}
                            >
                                {s.all(threads().length)}
                            </button>
                        </Show>
                    </h2>
                    <Threads
                        session={props.session}
                        threads={threads().slice(0, RECENT)}
                    />
                </section>
            </Show>
            <Show when={!list() && props.session.list.error()}>
                <p class="ask-aside">
                    {s.loadFailed}{" "}
                    <button
                        type="button"
                        class="ui-link"
                        onClick={() => void props.session.list.refresh()}
                    >
                        {s.retry}
                    </button>
                </p>
            </Show>
        </>
    );
}
