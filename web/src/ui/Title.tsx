// 标题文字：按词断行，不把一个词拆到两行。外层元素自己定字体和行数。

import { For, Show } from "solid-js";
import { needsGap, tidySpaces, titleWords } from "../text/typeset";

export default function Title(props: { text: string }) {
    const words = () => titleWords(tidySpaces(props.text));
    return (
        <span class="ui-words">
            <For each={words()}>
                {(word, index) => (
                    <>
                        {index() > 0 && <wbr />}
                        {/* 断点会让浏览器漏掉中西间隙，这里自己给。放在前一个词的末尾，换行后行首不留空 */}
                        <Show
                            when={needsGap(word, words()[index() + 1] ?? "")}
                            fallback={word}
                        >
                            <span class="gap-e">{word}</span>
                        </Show>
                    </>
                )}
            </For>
        </span>
    );
}
