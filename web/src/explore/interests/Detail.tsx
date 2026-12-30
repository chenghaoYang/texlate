// 选中的方向：叫什么、看多少是谁定的、从哪几篇论文看出来，以及今天的书架因为它多了什么。

import { createMemo, createSignal, For, Show, type JSX } from "solid-js";
import type { Edition, PaperCard } from "../../api/client";
import Icon from "../../components/Icon";
import { groupOf } from "../../library/shelf";
import PaperLockup from "../../paper/PaperLockup";
import Why from "../../paper/Why";
import { navigate } from "../../router";
import { composing } from "../../ui/keys";
import Title from "../../ui/Title";
import { broughtBy } from "./brought";
import {
    interests,
    mute,
    nameOf,
    pin,
    rename,
    unweigh,
    type Direction,
} from "./directions";
import { amountText } from "./Slip";
import { s } from "./strings";
import Trend from "./Trend";

/** 先列这么多篇，其余点开再看 */
const FEW = 4;

function Papers(props: {
    title: string;
    papers: PaperCard[];
    note?(paper: PaperCard): JSX.Element;
    /** 标题那一行的右边 */
    end?: JSX.Element;
}) {
    const [all, setAll] = createSignal(false);
    return (
        <section class="interest-papers">
            <header>
                <h3>
                    <Title text={props.title} />
                </h3>
                {props.end}
            </header>
            <For each={all() ? props.papers : props.papers.slice(0, FEW)}>
                {(paper) => (
                    <PaperLockup
                        paper={paper}
                        size="s"
                        note={props.note?.(paper)}
                        end={undefined}
                    />
                )}
            </For>
            <Show when={props.papers.length > FEW}>
                <button
                    type="button"
                    class="ui-link"
                    onClick={() => setAll((on) => !on)}
                >
                    {all() ? s.fewer : s.all(props.papers.length)}
                </button>
            </Show>
        </section>
    );
}

function Name(props: {
    direction: Direction;
    renaming: boolean;
    onRename(on: boolean): void;
}) {
    const name = () => nameOf(props.direction);
    let back: Element | null = null;
    const done = (text: string) => {
        if (!props.renaming) return;
        props.onRename(false);
        void rename(props.direction, text);
    };
    return (
        <Show
            when={props.renaming}
            fallback={
                <h3 class="interest-name">
                    <Title text={name()}>
                        <button
                            type="button"
                            class="ui-icon"
                            aria-label={s.rename}
                            title={s.rename}
                            onClick={() => props.onRename(true)}
                        >
                            <Icon name="edit" size={15} />
                        </button>
                    </Title>
                </h3>
            }
        >
            <input
                class="interest-name"
                aria-label={s.name}
                value={name()}
                maxLength={60}
                autocomplete="off"
                spellcheck={false}
                ref={(el) => {
                    back = document.activeElement;
                    queueMicrotask(() => {
                        el.focus();
                        el.select();
                    });
                }}
                onKeyDown={(e) => {
                    if (composing(e)) return;
                    if (e.key !== "Enter" && e.key !== "Escape") return;
                    e.preventDefault();
                    if (e.key === "Escape") e.currentTarget.value = name();
                    done(e.currentTarget.value);
                    if (back instanceof HTMLElement) back.focus();
                }}
                onBlur={(e) => done(e.currentTarget.value)}
            />
            <Show when={groupOf(props.direction.id)}>
                <p class="interest-note">{s.groupToo}</p>
            </Show>
        </Show>
    );
}

function Asking(props: { questions: string[] }) {
    return (
        <Show when={props.questions.length}>
            <section class="interest-asking">
                <h3>{s.asking}</h3>
                <For each={props.questions}>
                    {(question) => (
                        <button
                            type="button"
                            aria-label={s.ask(question)}
                            onClick={() => navigate({ page: "ask", question })}
                        >
                            <Icon name="ask" size={15} />
                            <span>
                                <Title text={question} />
                            </span>
                        </button>
                    )}
                </For>
            </section>
        </Show>
    );
}

export default function Detail(props: {
    direction: Direction;
    /** 今天这一期；在看往期时没有 */
    edition: Edition | undefined;
    renaming: boolean;
    onRename(on: boolean): void;
    onRemove(): void;
}) {
    const it = () => props.direction;
    const group = () => groupOf(it().id);
    const own = () => it().id.startsWith("own-") || !it().id;
    const papers = createMemo(() =>
        it().papers.flatMap((key) => interests.papers[key] ?? []),
    );
    const from = () => {
        const n = papers().length;
        return (group() ? s.grouped : own() ? s.own : s.noticed)(n);
    };
    const brought = createMemo(() =>
        props.edition ? broughtBy(it(), props.edition) : [],
    );
    /** 说不说得出今天的书架为它多了什么。说不出时右边空着一栏，把问题提上去 */
    const shelved = () => props.edition && !it().muted;
    const standing = () => {
        const amount = amountText(it());
        if (it().muted) return s.broughtMuted;
        if (it().tuned) return s.byHand(amount);
        return papers().length ? s.byLibrary(amount) : s.asWished(amount);
    };
    return (
        <>
            <div class="interest-about">
                <Name
                    direction={it()}
                    renaming={props.renaming}
                    onRename={(on) => props.onRename(on)}
                />
                <p class="interest-standing">
                    <Title text={standing()} />
                    <Show when={it().tuned && !it().muted}>
                        <button
                            type="button"
                            class="ui-link"
                            onClick={() => void unweigh(it())}
                        >
                            {s.unweigh}
                        </button>
                    </Show>
                </p>
                <Show when={it().summary}>
                    <p>
                        <Title text={it().summary} />
                    </p>
                </Show>
                <Show when={it().keywords.length}>
                    <p class="interest-note">
                        <Title text={s.topics(it().keywords)} />
                    </p>
                </Show>
                <Show when={it().id && !it().queries.length}>
                    <p class="interest-note">
                        <Title text={s.unsearchable} />
                    </p>
                </Show>
                <div class="interest-keys">
                    <button
                        type="button"
                        class="ui-pill"
                        title={s.pinHint}
                        onClick={() => void pin(it(), !it().pinned)}
                    >
                        <Icon name="pin" size={13} />
                        {it().pinned ? s.unpin : s.pin}
                    </button>
                    <button
                        type="button"
                        class="ui-pill"
                        title={s.muteHint}
                        onClick={() => void mute(it(), !it().muted)}
                    >
                        <Icon name={it().muted ? "eye" : "eyeOff"} size={13} />
                        {it().muted ? s.unmute : s.mute}
                    </button>
                    <button
                        type="button"
                        class="ui-pill"
                        title={s.removeHint(!!group())}
                        onClick={() => props.onRemove()}
                    >
                        <Icon name="trash" size={13} />
                        {s.remove}
                    </button>
                </div>
                <Trend direction={it()} />
                <Show when={shelved()}>
                    <Asking questions={it().questions} />
                </Show>
            </div>
            <div class="interest-lists">
                <Show
                    when={papers().length}
                    fallback={
                        <p class="interest-note">
                            <Title text={s.ownNone} />
                        </p>
                    }
                >
                    <Papers
                        title={from()}
                        papers={papers()}
                        end={
                            <Show when={group()}>
                                <button
                                    type="button"
                                    class="ui-link"
                                    onClick={() =>
                                        navigate({
                                            page: "tasks",
                                            group: it().id,
                                        })
                                    }
                                >
                                    {s.openGroup}
                                </button>
                            </Show>
                        }
                    />
                </Show>
                <Show
                    when={shelved()}
                    fallback={<Asking questions={it().questions} />}
                >
                    <Show
                        when={brought().length}
                        fallback={
                            <p class="interest-note">
                                <Title text={s.broughtNone} />
                            </p>
                        }
                    >
                        <Papers
                            title={s.brought(brought().length)}
                            papers={brought()}
                            note={(paper) => (
                                <Why
                                    reason={paper.reasons[0]}
                                    known={props.edition!.papers}
                                />
                            )}
                        />
                    </Show>
                </Show>
            </div>
        </>
    );
}
