// 标题文字：按词断行，不把一个词拆到两行。外层元素自己定字体和行数。
// clauses 用于大标题：放不下时先在分句处换行，一句仍放不下才在句中换。

import { For, Show } from "solid-js";
import {
    needsGap,
    tidySpaces,
    titleClauses,
    titleWords,
} from "../text/typeset";

/** 1/100、3-5 这样的数，浏览器会从符号处断行，这里把它们收成一段 */
const NUMBER = /([\w.]*\d[/–-]\d[\w.%]*[，。、；：！？]?)/;

function Word(props: { text: string }) {
    return (
        <For each={props.text.split(NUMBER)}>
            {(part, index) => (
                <Show when={index() % 2} fallback={part}>
                    <span class="ui-whole">{part}</span>
                </Show>
            )}
        </For>
    );
}

/** 一串不该拆开的小段，只在段与段之间换行 */
export function Words(props: { words: string[] }) {
    return (
        <For each={props.words}>
            {(word, index) => (
                <>
                    {index() > 0 && <wbr />}
                    {/* 断点会让浏览器漏掉中西间隙，这里自己给。放在前一个词的末尾，换行后行首不留空 */}
                    <Show
                        when={needsGap(word, props.words[index() + 1] ?? "")}
                        fallback={<Word text={word} />}
                    >
                        <span class="gap-e">
                            <Word text={word} />
                        </span>
                    </Show>
                </>
            )}
        </For>
    );
}

export default function Title(props: { text: string; clauses?: boolean }) {
    const text = () => tidySpaces(props.text);
    return (
        <span class="ui-words">
            <Show
                when={props.clauses}
                fallback={<Words words={titleWords(text())} />}
            >
                <For each={titleClauses(text())}>
                    {(words) => (
                        <span class="ui-clause">
                            <Words words={words} />
                        </span>
                    )}
                </For>
            </Show>
        </span>
    );
}
