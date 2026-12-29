// 速览里的内容：左边完整的首页，右边题目、作者、一句话贡献、关键数字和动作。
// 不用滚动就能看完；摘要写不下时在自己那一块里滚。

import { createEffect, createMemo, For, on, Show } from "solid-js";
import type { PaperCard } from "../api/client";
import { canonStrip } from "../arxivId";
import { splitValue } from "../blocks/numbers";
import Icon from "../components/Icon";
import { isSaved, titleOf, toggleSaved } from "../explore/papers";
import { currentLang } from "../i18n";
import MathText, { hasMath } from "../text/MathText";
import Title from "../ui/Title";
import { gistOf } from "./gist";
import { glanceOf } from "./glance";
import { linkOf } from "./menu";
import type { PeekFrame } from "./peekFrame";
import PeekStage from "./PeekStage";
import { published, s } from "./strings";
import Why from "./Why";
import "./peek.css";

function Text(props: { text: string; /** 按词断行 */ words?: boolean }) {
    return (
        <Show
            when={props.words && !hasMath(props.text)}
            fallback={<MathText text={props.text} />}
        >
            <Title text={props.text} />
        </Show>
    );
}

const english = (text: string) => !/\p{Script=Han}/u.test(text);

/** 名片上没有的用取来的补上；简介与摘要优先界面语言写的那份 */
function completed(
    own: PaperCard,
    full: PaperCard | undefined,
    zh: boolean,
): PaperCard {
    if (!full) return own;
    const told = (mine: string, theirs: string) =>
        !mine || (zh && theirs && english(mine) && !english(theirs))
            ? theirs
            : mine;
    // 连简介都没有的，题目多半只是编号，或参考文献里的写法
    const bare = !own.summary && !own.abstract;
    return {
        ...own,
        title: (bare && full.title) || own.title,
        title_zh: own.title_zh || full.title_zh,
        authors: own.authors.length ? own.authors : full.authors,
        org: own.org || full.org,
        published: own.published || full.published,
        summary: told(own.summary, full.summary),
        abstract: told(own.abstract, full.abstract),
        reasons: own.reasons.length ? own.reasons : full.reasons,
    };
}

const MOST_AUTHORS = 3;
const MOST_FIGURES = 6;

export default function PeekBody(props: {
    paper: PaperCard;
    frame: PeekFrame;
    px: number;
    piece(el: HTMLElement): void;
    /** 打开论文；库外的是去翻译 */
    onOpen(): void;
    onAsk(): void;
}) {
    let more!: HTMLDivElement;
    const zh = currentLang() === "zh";
    const glance = () => glanceOf(props.paper);
    const paper = createMemo(() =>
        completed(props.paper, glance()?.paper, zh),
    );
    const title = () => titleOf(paper(), zh);
    const gist = createMemo(() => gistOf(paper()));
    /** 作者、机构、年月，有什么写什么 */
    const facts = () => {
        const { authors, org, published: date } = paper();
        const all = authors.length <= MOST_AUTHORS;
        const who = all ? authors : authors.slice(0, MOST_AUTHORS - 1);
        return [
            who.length ? s.authors(who, all) : "",
            org,
            published(date),
        ].filter(Boolean);
    };
    const numbers = () => glance()?.numbers ?? [];
    const figures = () =>
        (glance()?.figures ?? [])
            .flatMap((figure) => {
                const image = figure.images[0];
                return image ? [{ figure, image }] : [];
            })
            .slice(0, MOST_FIGURES);
    createEffect(
        on(
            () => props.paper.key,
            () => (more.scrollTop = 0),
            { defer: true },
        ),
    );
    return (
        <article
            class="peek hued"
            classList={{ tall: props.frame.tall }}
            style={{ "--hue": paper().art.hue }}
        >
            <PeekStage
                paper={props.paper}
                px={props.px}
                tall={props.frame.tall}
                sides={glance()?.sides ?? []}
                piece={(el) => props.piece(el)}
            />
            <div class="peek-text">
                <header aria-live="polite">
                    <h2
                        title={title()}
                        lang={english(title()) ? "en" : undefined}
                    >
                        <Title text={title()} />
                    </h2>
                    <Show when={title() !== paper().title}>
                        <p class="peek-original" lang="en">
                            {paper().title}
                        </p>
                    </Show>
                    <Show when={facts().length || linkOf(paper())}>
                        <p class="peek-by">
                            <For each={facts()}>
                                {(part) => <span>{part}</span>}
                            </For>
                            <Show when={linkOf(paper())}>
                                {(link) => (
                                    <a
                                        href={link()}
                                        target="_blank"
                                        rel="noreferrer"
                                    >
                                        arXiv{" "}
                                        {canonStrip(paper().arxiv_id).base}
                                    </a>
                                )}
                            </Show>
                        </p>
                    </Show>
                </header>
                <div class="peek-more" ref={(el) => (more = el)}>
                    <Show
                        when={gist().lead}
                        fallback={
                            <Show when={glance()?.note}>
                                {(note) => <p class="ui-note">{note()}</p>}
                            </Show>
                        }
                    >
                        <p
                            class="peek-lead"
                            lang={english(gist().lead) ? "en" : undefined}
                        >
                            <Text text={gist().lead} words />
                        </p>
                    </Show>
                    <Show when={numbers().length}>
                        <dl class="peek-numbers" aria-label={s.numbers}>
                            <For each={numbers()}>
                                {(item) => {
                                    const [digits, unit] = splitValue(
                                        item.value,
                                        item.unit,
                                    );
                                    return (
                                        <div title={item.note}>
                                            <dt>{item.label}</dt>
                                            <dd>
                                                {digits}
                                                <Show when={unit}>
                                                    <small>{unit}</small>
                                                </Show>
                                            </dd>
                                        </div>
                                    );
                                }}
                            </For>
                        </dl>
                    </Show>
                    <Show when={paper().reasons.length}>
                        <ul class="peek-why">
                            <For each={paper().reasons.slice(0, 2)}>
                                {(reason) => (
                                    <li>
                                        <Why
                                            reason={reason}
                                            known={glance()?.known ?? {}}
                                        />
                                    </li>
                                )}
                            </For>
                        </ul>
                    </Show>
                    <Show when={figures().length}>
                        <div class="peek-figures">
                            <For each={figures()}>
                                {({ figure, image }) => (
                                    <img
                                        src={image.url}
                                        width={image.width}
                                        height={image.height}
                                        alt={s.figure(figure.label)}
                                        title={
                                            (zh && figure.caption_zh) ||
                                            figure.caption
                                        }
                                        loading="lazy"
                                        decoding="async"
                                        draggable={false}
                                    />
                                )}
                            </For>
                        </div>
                    </Show>
                    <Show when={gist().rest}>
                        <p
                            class="peek-rest"
                            lang={english(gist().rest) ? "en" : undefined}
                        >
                            <Text text={gist().rest} />
                        </p>
                    </Show>
                </div>
                <footer>
                    <Show when={paper().task_id || paper().arxiv_id}>
                        <button
                            type="button"
                            class="ui-pill solid lg"
                            onClick={() => props.onOpen()}
                        >
                            {paper().task_id ? s.open : s.translate}
                        </button>
                    </Show>
                    <button
                        type="button"
                        class="btn-ghost"
                        aria-pressed={isSaved(paper())}
                        onClick={() => void toggleSaved(paper())}
                    >
                        <Icon
                            name="bookmark"
                            size={15}
                            weight={isSaved(paper()) ? "fill" : "bold"}
                        />
                        {isSaved(paper()) ? s.saved : s.save}
                    </button>
                    <button
                        type="button"
                        class="btn-ghost"
                        onClick={() => props.onAsk()}
                    >
                        <Icon name="ask" size={15} />
                        {s.ask}
                    </button>
                </footer>
            </div>
        </article>
    );
}
