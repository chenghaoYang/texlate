// 速览里的内容：左边完整的首页，右边题目、作者、一句话贡献、关键数字和动作。
// 不用滚动就能看完；摘要写不下时在自己那一块里滚。

import {
    createEffect,
    createMemo,
    For,
    Match,
    on,
    Show,
    Switch,
} from "solid-js";
import type { PaperCard } from "../api/client";
import { canonStrip } from "../arxivId";
import { splitValue } from "../blocks/numbers";
import Icon from "../components/Icon";
import { topicsOf } from "../explore/charts/topicLabels";
import {
    alphaxivOf,
    isSaved,
    linkOf,
    onlyOnAlphaxiv,
    readableTask,
    runningTask,
    titleOf,
    toggleSaved,
} from "../explore/papers";
import { currentLang } from "../i18n";
import MathText, { hasMath } from "../text/MathText";
import Title from "../ui/Title";
import { gistOf } from "./gist";
import { glanceOf, guideOf } from "./glance";
import type { PeekFrame } from "./peekFrame";
import PeekStage from "./PeekStage";
import { published, s } from "./strings";
import Why from "./Why";
import "./peek.css";

/** 按词断行，末行至少有一个完整的词；带公式的交给公式排版 */
function Text(props: { text: string }) {
    return (
        <Show when={hasMath(props.text)} fallback={<Title text={props.text} />}>
            <MathText text={props.text} />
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
        topics: own.topics.length ? own.topics : full.topics,
        summary: told(own.summary, full.summary),
        abstract: told(own.abstract, full.abstract),
        reasons: own.reasons.length ? own.reasons : full.reasons,
    };
}

const MOST_AUTHORS = 3;
const MOST_FIGURES = 6;
const MOST_TOPICS = 4;

export default function PeekBody(props: {
    paper: PaperCard;
    frame: PeekFrame;
    px: number;
    piece(el: HTMLElement): void;
    /** 打开论文；库外的是去翻译 */
    onOpen(): void;
    onAsk(): void;
    /** 去看这个方向的榜单 */
    onTopic(value: string): void;
}) {
    let more!: HTMLDivElement;
    const zh = currentLang() === "zh";
    const glance = () => glanceOf(props.paper);
    const paper = createMemo(() => completed(props.paper, glance()?.paper, zh));
    const title = () => titleOf(paper(), zh);
    const only = () => onlyOnAlphaxiv(props.paper);
    const guide = createMemo(() => guideOf(props.paper));
    const guideLang = () =>
        english(guide()[0]?.points[0] ?? "") ? "en" : undefined;
    /** 没有界面这种语言的导读，给的是另一种 */
    const foreign = () => zh === !!guideLang();
    const gist = createMemo(() => gistOf(paper()));
    /** 作者、机构、年月，有什么写什么；库外的再写有多少人在看 */
    const facts = () => {
        const { authors, org, published: date, task_id, ...heat } = paper();
        const all = authors.length <= MOST_AUTHORS;
        const who = all ? authors : authors.slice(0, MOST_AUTHORS - 1);
        const seen = task_id
            ? []
            : (["views", "likes", "stars"] as const).map((name) =>
                  heat[name] ? s[name](heat[name]) : "",
              );
        return [
            who.length ? s.authors(who, all) : "",
            org,
            published(date),
            ...seen,
        ].filter(Boolean);
    };
    const links = () => {
        const { arxiv_id } = paper();
        const id = arxiv_id && canonStrip(arxiv_id).base;
        return [
            { name: `arXiv ${id}`, href: id && linkOf(paper()) },
            { name: "alphaXiv", href: alphaxivOf(paper()) },
        ].filter(({ href }) => href);
    };
    const topics = () => topicsOf(paper()).slice(0, MOST_TOPICS);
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
                    <Show when={facts().length || links().length}>
                        <p class="peek-by">
                            <For each={facts()}>
                                {(part) => (
                                    <>
                                        <span>{part}</span>
                                        <wbr />
                                    </>
                                )}
                            </For>
                            <For each={links()}>
                                {({ name, href }) => (
                                    <>
                                        <a
                                            href={href}
                                            target="_blank"
                                            rel="noreferrer"
                                        >
                                            {name}
                                        </a>
                                        <wbr />
                                    </>
                                )}
                            </For>
                        </p>
                    </Show>
                    <Show when={topics().length}>
                        <p class="peek-topics">
                            <For each={topics()}>
                                {({ value, name }) => (
                                    <button
                                        type="button"
                                        title={s.sameTopic}
                                        onClick={() => props.onTopic(value)}
                                    >
                                        {name}
                                    </button>
                                )}
                            </For>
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
                            <Text text={gist().lead} />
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
                                        class="paper-figure"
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
                    <Show when={guide().length}>
                        <section class="peek-guide">
                            <Show when={foreign()}>
                                <p>{s.guideForeign}</p>
                            </Show>
                            <For each={guide()}>
                                {({ name, points }) => (
                                    <>
                                        <h3>{s.guide[name]}</h3>
                                        <ul lang={guideLang()}>
                                            <For each={points}>
                                                {(point) => (
                                                    <li>
                                                        <Text text={point} />
                                                    </li>
                                                )}
                                            </For>
                                        </ul>
                                    </>
                                )}
                            </For>
                            <Show when={!foreign()}>
                                <p>{s.guideFrom}</p>
                            </Show>
                        </section>
                    </Show>
                </div>
                <footer>
                    <button
                        type="button"
                        class="ui-pill solid lg"
                        onClick={() => props.onOpen()}
                    >
                        <Switch fallback={s.translate}>
                            <Match when={readableTask(paper())}>{s.open}</Match>
                            <Match when={only()}>{s.site}</Match>
                            <Match when={runningTask(paper())}>
                                {s.progress}
                            </Match>
                        </Switch>
                    </button>
                    <Show when={!only()}>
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
                    </Show>
                </footer>
            </div>
        </article>
    );
}
