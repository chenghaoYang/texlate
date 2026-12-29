// 常驻底部的提问框：回车提问，⇧回车换行，回答途中发送键变成停止。

import { createSignal, Show } from "solid-js";
import Icon from "../components/Icon";
import { s } from "./strings";

export default function Composer(props: {
    answering: boolean;
    /** 返回这个问题有没有送出去 */
    onAsk(question: string): Promise<boolean>;
    onStop(): void;
}) {
    const [text, setText] = createSignal("");
    const [sending, setSending] = createSignal(false);
    const ready = () => !!text().trim() && !props.answering && !sending();

    const send = async () => {
        if (!ready()) return;
        const question = text().trim();
        setSending(true);
        setText("");
        // 没送出去就把字还回来，除非已经在写别的
        if (!(await props.onAsk(question)) && !text()) setText(question);
        setSending(false);
    };

    return (
        <form
            class="insight-composer"
            onSubmit={(e) => {
                e.preventDefault();
                void send();
            }}
        >
            <div class="insight-ask ui-glass">
                <textarea
                    rows={1}
                    placeholder={s.ask}
                    aria-label={s.ask}
                    value={text()}
                    onInput={(e) => setText(e.currentTarget.value)}
                    onKeyDown={(e) => {
                        // 输入法选字时的回车与 Esc 归输入法
                        if (e.isComposing || e.keyCode === 229) return;
                        if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            void send();
                        } else if (e.key === "Escape") {
                            // 先退出输入框，写了一半的字留着
                            e.preventDefault();
                            e.stopPropagation();
                            e.currentTarget.blur();
                        }
                    }}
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
