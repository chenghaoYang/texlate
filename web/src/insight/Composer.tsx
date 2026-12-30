// 常驻底部的提问框：回车提问，⇧回车换行，回答途中发送键变成停止。
// 点了图上的一项，它先放在框里，等人写下想问什么。

import { batch, createSignal, createUniqueId, Show } from "solid-js";
import Icon from "../components/Icon";
import Room, { tooLong } from "../explore/ask/Room";
import { s as asking } from "../explore/ask/strings";
import { liftToasts } from "../ui/bottomBar";
import { growWith } from "../ui/grow";
import { composing } from "../ui/keys";
import type { Draft } from "./draft";
import { s } from "./strings";

export default function Composer(props: {
    draft: Draft;
    answering: boolean;
    ref(field: HTMLTextAreaElement): void;
    /** 返回这个问题有没有送出去 */
    onAsk(question: string): Promise<boolean>;
    onStop(): void;
}) {
    let box!: HTMLDivElement;
    liftToasts(() => box);
    const roomId = createUniqueId();
    const [sending, setSending] = createSignal(false);
    const ready = () =>
        !!props.draft.question() &&
        !tooLong(props.draft.question()) &&
        !props.answering &&
        !sending();
    const fill = (text: string, item: ReturnType<Draft["item"]>) =>
        batch(() => {
            props.draft.setText(text);
            props.draft.setItem(item);
        });

    const send = async () => {
        if (!ready()) return;
        const { text, item, question } = props.draft;
        const kept = [text(), item()] as const;
        const words = question();
        setSending(true);
        fill("", undefined);
        // 没送出去就把字还回来，除非已经在写别的
        if (!(await props.onAsk(words)) && !text()) fill(...kept);
        setSending(false);
    };

    const onKeyDown = (
        e: KeyboardEvent & { currentTarget: HTMLTextAreaElement },
    ) => {
        // 输入法选字时的回车与 Esc 归输入法
        if (composing(e)) return;
        if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            void send();
        } else if (e.key === "Escape") {
            // 先退出输入框，写了一半的字留着
            e.preventDefault();
            e.stopPropagation();
            e.currentTarget.blur();
        } else if (e.key === "Backspace" && !props.draft.text()) {
            props.draft.setItem(undefined);
        }
    };

    return (
        <form
            class="insight-composer"
            onSubmit={(e) => {
                e.preventDefault();
                void send();
            }}
        >
            <div ref={(el) => (box = el)} class="insight-ask ui-glass">
                <Show when={props.draft.item()}>
                    {(item) => (
                        <div class="insight-about">
                            <button
                                type="button"
                                aria-label={asking.dropItem}
                                title={item().title}
                                onClick={() => props.draft.setItem(undefined)}
                            >
                                <span>{item().name}</span>
                                <b>{item().value}</b>
                                <Icon name="close" size={9} />
                            </button>
                        </div>
                    )}
                </Show>
                <Room id={roomId} question={props.draft.question()} />
                <textarea
                    ref={(el) => {
                        props.ref(el);
                        growWith(el, () => props.draft.text());
                    }}
                    rows={1}
                    placeholder={props.draft.item() ? asking.askItem : s.ask}
                    aria-label={s.ask}
                    aria-describedby={roomId}
                    aria-invalid={tooLong(props.draft.question()) || undefined}
                    value={props.draft.text()}
                    onInput={(e) => props.draft.setText(e.currentTarget.value)}
                    onKeyDown={onKeyDown}
                />
                <Show
                    when={props.answering}
                    fallback={
                        <button
                            type="submit"
                            class="insight-send"
                            aria-label={s.send}
                            title={s.send}
                            disabled={!ready()}
                        >
                            <Icon name="arrowUp" size={15} />
                        </button>
                    }
                >
                    <button
                        type="button"
                        class="insight-send stop"
                        aria-label={s.stopAnswer}
                        title={s.stopAnswer}
                        onClick={() => props.onStop()}
                    >
                        <Icon name="stop" size={12} weight="fill" />
                    </button>
                </Show>
            </div>
        </form>
    );
}
