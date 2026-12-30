// StoryPage —— 一则故事。盖在今日页上面，今日页留在原处不动：
// 从卡片展开、收回卡片，网址随之改变，因此可以直接打开、可以后退。

import {
    createEffect,
    createSignal,
    For,
    on,
    onCleanup,
    onMount,
    Show,
} from "solid-js";
import { Dynamic } from "solid-js/web";
import type { Edition, PaperCard, Story } from "../../api/client";
import { BlockList } from "../../blocks/BlockView";
import Icon from "../../components/Icon";
import { calmMotion } from "../../motion/spring";
import { firstSentence } from "../../paper/gist";
import PaperLockup from "../../paper/PaperLockup";
import { roam } from "../../paper/roam";
import { navigate } from "../../router";
import { assistantName } from "../../stores/assistants";
import { holdPlace } from "../../typography/hold";
import { provideLongText } from "../../typography/settings";
import TypeButton from "../../typography/TypeButton";
import { provideCommands } from "../../ui/commands";
import Title from "../../ui/Title";
import { FACES } from "./faces";
import Headline from "./Headline";
import { askLabel } from "./names";
import StairChart from "./StairChart";
import { flightOf } from "./stairs";
import { printed } from "./StoryCard";
import { s } from "./strings";
import { createUnfold } from "./unfold";
import "./story.css";

export interface StoryPageProps {
    story: Story;
    /** 这一期的故事，按今日页上从上到下、从左到右的先后 */
    order: readonly Story[];
    edition: Edition;
    /** 这一期是往期 */
    past: boolean;
    /** 为假时收回卡片，收完后 onGone */
    open: boolean;
    /** 今日页里的那张卡；reveal 时先把它滚进画面 */
    card(reveal: boolean): HTMLElement | undefined;
    /** 不做展开动画：由键盘触发、直接打开网址，或在故事之间切换 */
    still(): boolean;
    onLeave(): void;
    onGone(): void;
    onTurn(story: Story): void;
}

/** 问题本身就是标题的两种故事，不写也能直接问 */
const ASKING: readonly Story["format"][] = ["gap", "question"];

export default function StoryPage(props: StoryPageProps) {
    let layer!: HTMLDivElement;
    let scroller!: HTMLDivElement;
    let cover!: HTMLDivElement;
    let words!: HTMLElement;
    let bar!: HTMLDivElement;
    let dim!: HTMLDivElement;

    const place = () =>
        props.order.findIndex(({ id }) => id === props.story.id);
    const beside = (by: 1 | -1) => props.order[place() + by];
    const papers = () =>
        props.story.papers.flatMap((key) => props.edition.papers[key] ?? []);
    /** 正文里已经列过论文的，后面不再列一遍 */
    const listed = () =>
        props.story.blocks.some((block) => block.type === "papers");

    onMount(() => {
        const unfold = createUnfold({ layer, cover, words, bar, dim });
        const quiet = () => props.still() || calmMotion();
        if (quiet()) unfold.jump(1);
        else void unfold.go(1, props.card(false));
        scroller.focus({ preventScroll: true });
        createEffect(
            on(
                () => props.open,
                (open) => {
                    if (open) void unfold.go(1, props.card(false));
                    else if (quiet()) props.onGone();
                    else void unfold.go(0, props.card(true)).then(props.onGone);
                },
                { defer: true },
            ),
        );
        onCleanup(unfold.stop);
    });
    provideLongText({
        text: () => words.textContent,
        hold: (change) => holdPlace(scroller, change),
    });

    const turn = (by: 1 | -1) => {
        const next = beside(by);
        if (next) props.onTurn(next);
    };
    const back = () => (props.past ? s.backPast : s.back);
    provideCommands(() => ({
        subject: props.story.title,
        commands: [
            {
                id: "story-back",
                label: back(),
                icon: "chevronLeft",
                keys: "⎋",
                disabled: !props.open,
                run: props.onLeave,
            },
            {
                id: "story-previous",
                label: s.previous,
                icon: "arrowLeft",
                keys: "←",
                disabled: !beside(-1),
                run: () => turn(-1),
            },
            {
                id: "story-next",
                label: s.next,
                icon: "arrowRight",
                keys: "→",
                disabled: !beside(1),
                run: () => turn(1),
            },
        ],
    }));

    return (
        <div class="story-page" classList={{ leaving: !props.open }}>
            <div class="story-dim" ref={(el) => (dim = el)} />
            <div
                class="story-layer"
                ref={(el) => (layer = el)}
                style={printed(props.story.art.hue)}
            >
                <div
                    class="story-scroll"
                    ref={(el) => (scroller = el)}
                    tabindex="-1"
                    role="region"
                    aria-labelledby="story-title"
                    data-roam-scope
                    onKeyDown={roam}
                >
                    <div
                        class="ui-bar"
                        data-window-drag
                        ref={(el) => (bar = el)}
                    >
                        <span class="ui-tools">
                            <button
                                type="button"
                                class="ui-icon story-back"
                                aria-label={back()}
                                title={`${back()} ⎋`}
                                onClick={() => props.onLeave()}
                            >
                                <Icon name="chevronLeft" size={17} />
                                {props.past ? s.past : s.title}
                            </button>
                        </span>
                        <span class="ui-bar-title" aria-hidden="true">
                            <Title text={props.story.title} />
                        </span>
                        <div class="ui-bar-tools">
                            <span class="ui-tools">
                                <TypeButton />
                            </span>
                            <span class="ui-tools story-pager">
                                <button
                                    type="button"
                                    class="ui-icon"
                                    aria-label={s.previous}
                                    title={`${s.previous} ←`}
                                    disabled={!beside(-1)}
                                    onClick={() => turn(-1)}
                                >
                                    <Icon name="chevronLeft" size={17} />
                                </button>
                                <span>
                                    {place() + 1}/{props.order.length}
                                </span>
                                <button
                                    type="button"
                                    class="ui-icon"
                                    aria-label={s.next}
                                    title={`${s.next} →`}
                                    disabled={!beside(1)}
                                    onClick={() => turn(1)}
                                >
                                    <Icon name="chevronRight" size={17} />
                                </button>
                            </span>
                        </div>
                    </div>
                    <div class="story-columns">
                        <div
                            class="story-plate"
                            data-stage
                            ref={(el) => (cover = el)}
                        >
                            <Show
                                when={flightOf(props.story)}
                                fallback={
                                    <Dynamic
                                        component={FACES[props.story.format]}
                                        story={props.story}
                                        papers={papers()}
                                        span="narrow"
                                        bare
                                    />
                                }
                            >
                                {(flight) => (
                                    <StairChart
                                        story={props.story}
                                        flight={flight()}
                                        papers={props.edition.papers}
                                    />
                                )}
                            </Show>
                        </div>
                        <article class="story-text" ref={(el) => (words = el)}>
                            <header>
                                <p class="story-kicker">{props.story.kicker}</p>
                                <h1 id="story-title">
                                    <Headline
                                        story={props.story}
                                        papers={papers()}
                                    />
                                </h1>
                                <Show when={props.story.dek}>
                                    <p class="story-lead">
                                        <Title text={props.story.dek} />
                                    </p>
                                </Show>
                                <p class="story-by">
                                    {s.byline(
                                        props.story.minutes,
                                        props.story.by === "agent" &&
                                            props.edition.agent
                                            ? s.byAgent(
                                                  assistantName(
                                                      props.edition.agent,
                                                  ),
                                              )
                                            : s.byLocal,
                                    )}
                                </p>
                            </header>
                            <BlockList
                                blocks={props.story.blocks}
                                context={{ papers: props.edition.papers }}
                            />
                            <Show when={!listed() && papers().length}>
                                <section class="story-papers">
                                    <h2>{s.related}</h2>
                                    <For each={papers()}>
                                        {(paper) => (
                                            <PaperLockup paper={paper} />
                                        )}
                                    </For>
                                </section>
                            </Show>
                            <AskOn story={props.story} papers={papers()} />
                            <Show when={beside(1)}>
                                {(next) => (
                                    <button
                                        type="button"
                                        class="story-next"
                                        onClick={() => turn(1)}
                                    >
                                        <span class="story-next-art">
                                            <Dynamic
                                                component={FACES[next().format]}
                                                story={next()}
                                                papers={next().papers.flatMap(
                                                    (key) =>
                                                        props.edition.papers[
                                                            key
                                                        ] ?? [],
                                                )}
                                                span="narrow"
                                                bare
                                            />
                                        </span>
                                        <span>
                                            <small>{s.next}</small>
                                            <strong>
                                                <Title text={next().title} />
                                            </strong>
                                            <span>
                                                <b>{next().kicker}</b>
                                                <Title
                                                    text={firstSentence(
                                                        next().dek,
                                                    )}
                                                />
                                            </span>
                                        </span>
                                        <Icon name="chevronRight" size={17} />
                                    </button>
                                )}
                            </Show>
                        </article>
                    </div>
                </div>
            </div>
        </div>
    );
}

/** 带着这则故事的论文去提问 */
function AskOn(props: { story: Story; papers: PaperCard[] }) {
    const [text, setText] = createSignal("");
    const label = () => askLabel(props.story, props.papers);
    const ready = () => ASKING.includes(props.story.format);
    const question = () => text().trim() || (ready() ? props.story.title : "");
    return (
        <form
            class="story-ask"
            onSubmit={(e) => {
                e.preventDefault();
                if (!question()) return;
                navigate({
                    page: "ask",
                    question: question(),
                    scope: props.story.papers,
                });
            }}
        >
            <h2>
                <Title text={label()} />
            </h2>
            <div>
                <input
                    type="text"
                    value={text()}
                    aria-label={label()}
                    placeholder={ready() ? props.story.title : s.askHint}
                    onInput={(e) => setText(e.currentTarget.value)}
                />
                <button
                    type="submit"
                    class="ui-pill solid lg"
                    disabled={!question()}
                >
                    {s.send}
                </button>
            </div>
        </form>
    );
}
