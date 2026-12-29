// 提问框。首页是一张大的，提问以后收成底部的胶囊，是同一个输入框，写了一半的字
// 和选好的论文都跟着走。回车发送，⇧回车换行；打 @ 选论文，也可以把论文拖进来。

import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js";
import type { PaperCard } from "../../api/client";
import Icon from "../../components/Icon";
import { currentLang } from "../../i18n";
import PaperFace from "../../paper/PaperFace";
import { growWith } from "../../ui/grow";
import { composing } from "../../ui/keys";
import { shortOf, titleOf } from "../papers";
import {
    addPapers,
    dropPaper,
    isPicked,
    item,
    papers,
    setItem,
    setText,
    setWeb,
    text,
    web,
    wording,
} from "./draft";
import { search } from "./library";
import Picker from "./Picker";
import Room, { tooLong } from "./Room";
import { s } from "./strings";

/** 光标前面正在打的 @词。邮箱里的 @ 前面是字母，不算 */
const MENTION = /(?<![\w.@])@([^\s@，。、？！；：,?!;:]{0,40})$/;

const STEPS: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };

export interface ComposerHandle {
    box: HTMLElement;
    field: HTMLTextAreaElement;
}

export default function Composer(props: {
    /** 首页的大框，还是底部的胶囊 */
    large: boolean;
    answering: boolean;
    /** 可以指定的论文 */
    choices: readonly PaperCard[];
    /** 正拖着论文 */
    over: boolean;
    ref(handle: ComposerHandle): void;
    onSend(): void;
    onStop(): void;
}) {
    let box!: HTMLDivElement;
    let field!: HTMLTextAreaElement;
    const listId = createUniqueId();
    const roomId = createUniqueId();
    const zh = currentLang() === "zh";
    const [mention, setMention] = createSignal<{
        from: number;
        name: string;
    }>();
    const [at, setAt] = createSignal(0);
    const hits = createMemo(() => {
        const now = mention();
        return now ? search(props.choices, now.name).slice(0, 40) : [];
    });
    const ready = () => !!text().trim() && !tooLong(wording());

    /** 光标挪动或打字之后，看看是不是在写 @ */
    const look = () => {
        const caret = field.selectionStart;
        const hit =
            caret === field.selectionEnd
                ? MENTION.exec(field.value.slice(0, caret))
                : null;
        const next = hit
            ? { from: caret - hit[0].length, name: hit[1] }
            : undefined;
        if (next?.from === mention()?.from && next?.name === mention()?.name)
            return;
        setMention(next);
        setAt(0);
    };
    /** 按钮与 @ 键同一个入口：在光标处写下 @，名单随之打开 */
    const summon = () => {
        field.focus();
        const caret = field.selectionStart;
        const before = field.value.slice(0, caret);
        const glue = /[\w.@]$/.test(before) ? " @" : "@";
        field.setRangeText(glue, caret, field.selectionEnd, "end");
        setText(field.value);
        look();
    };
    const choose = (paper: PaperCard | undefined) => {
        const now = mention();
        if (!now || !paper) return;
        field.setRangeText("", now.from, field.selectionStart, "end");
        setText(field.value);
        if (isPicked(paper)) dropPaper(paper);
        else addPapers([paper]);
        setMention(undefined);
        field.focus();
    };

    const send = () => {
        setMention(undefined);
        props.onSend();
    };

    const onKeyDown = (e: KeyboardEvent) => {
        // 输入法选字时的回车、方向键与 Esc 都归输入法
        if (composing(e)) return;
        const step = STEPS[e.key];
        // 名单里没有论文时没得可选，按键照平常的用
        if (step && hits().length) {
            setAt((i) => (i + step + hits().length) % hits().length);
        } else if (
            /^(Enter|Tab)$/.test(e.key) &&
            !e.shiftKey &&
            hits().length
        ) {
            choose(hits()[at()]);
        } else if (e.key === "Escape" && mention()) {
            setMention(undefined);
        } else if (e.key === "Enter" && !e.shiftKey) {
            send();
        } else if (e.key === "Escape") {
            // 先退出输入框，写了一半的字留着
            field.blur();
        } else if (e.key === "Backspace" && !text() && papers().length) {
            dropPaper(papers().at(-1)!);
        } else return;
        e.preventDefault();
        e.stopPropagation();
    };

    return (
        <form
            class="ask-composer"
            classList={{ large: props.large }}
            onSubmit={(e) => {
                e.preventDefault();
                send();
            }}
        >
            <div
                ref={(el) => {
                    box = el;
                    queueMicrotask(() => props.ref({ box, field }));
                }}
                class="ask-box ui-glass"
                data-over={props.over || undefined}
                // 点框里的空白处等于点输入框
                onPointerDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    e.preventDefault();
                    field.focus();
                }}
            >
                <Show when={papers().length || item()}>
                    <div class="ask-scope">
                        <For each={papers()}>
                            {(paper) => (
                                <button
                                    type="button"
                                    class="ask-paper"
                                    title={titleOf(paper, zh)}
                                    aria-label={s.dropPaper(shortOf(paper, zh))}
                                    onClick={() => dropPaper(paper)}
                                >
                                    <PaperFace paper={paper} />
                                    <span>{shortOf(paper, zh)}</span>
                                    <Icon name="close" size={9} />
                                </button>
                            )}
                        </For>
                        <Show when={item()}>
                            {(now) => (
                                <button
                                    type="button"
                                    class="ask-item"
                                    aria-label={s.dropItem}
                                    title={now().title}
                                    onClick={() => setItem(undefined)}
                                >
                                    <span>{now().name}</span>
                                    <b>{now().value}</b>
                                    <Icon name="close" size={9} />
                                </button>
                            )}
                        </Show>
                    </div>
                </Show>
                <textarea
                    ref={(el) => {
                        field = el;
                        growWith(el, text);
                    }}
                    rows={props.large ? 2 : 1}
                    placeholder={
                        item() ? s.askItem : props.large ? s.write : s.followUp
                    }
                    aria-label={s.ask}
                    aria-describedby={roomId}
                    aria-invalid={tooLong(wording()) || undefined}
                    role="combobox"
                    aria-expanded={!!mention()}
                    aria-controls={listId}
                    aria-autocomplete="list"
                    aria-activedescendant={
                        mention() && hits().length
                            ? `${listId}-${at()}`
                            : undefined
                    }
                    value={text()}
                    onInput={(e) => {
                        setText(e.currentTarget.value);
                        // 拼音还没选字时不找，免得名单跟着半截拼音跳
                        if (!e.isComposing) look();
                    }}
                    onCompositionEnd={look}
                    onKeyUp={(e) => /^(Arrow|Home|End)/.test(e.key) && look()}
                    onClick={look}
                    onBlur={() => setMention(undefined)}
                    onKeyDown={onKeyDown}
                />
                <Room id={roomId} question={wording()} />
                <button
                    type="button"
                    class="ui-icon ask-add"
                    title={`${s.addPaper} @`}
                    aria-label={s.addPaper}
                    // 焦点留在输入框里，名单才不会刚开就关
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={summon}
                >
                    <Icon name="plus" size={16} />
                </button>
                <button
                    type="button"
                    class="ask-web"
                    aria-pressed={web()}
                    aria-label={s.web}
                    title={s.webHint}
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={() => setWeb(!web())}
                >
                    <Icon name="globe" size={15} />
                    <span>{s.web}</span>
                </button>
                <Show
                    when={props.answering}
                    fallback={
                        <button
                            type="submit"
                            class="ask-send"
                            aria-label={s.send}
                            title={`${s.send} ↩`}
                            disabled={!ready()}
                        >
                            <Icon name="arrowUp" size={16} />
                        </button>
                    }
                >
                    <button
                        type="button"
                        class="ask-send stop"
                        aria-label={s.stop}
                        title={`${s.stop} ⌘.`}
                        onClick={() => props.onStop()}
                    >
                        <Icon name="stop" size={12} weight="fill" />
                    </button>
                </Show>
            </div>
            <Show when={mention()}>
                {(now) => (
                    <Picker
                        id={listId}
                        papers={hits()}
                        name={now().name}
                        at={at()}
                        onAt={setAt}
                        onChoose={choose}
                    />
                )}
            </Show>
        </form>
    );
}
