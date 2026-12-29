// 标题文字：按词断行，不把一个词拆到两行。外层元素自己定字体和行数。

import { For, Show } from "solid-js";
import { tidySpaces, titleWords } from "../text/typeset";

export default function Title(props: { text: string }) {
    return (
        <span class="ui-words">
            <For each={titleWords(tidySpaces(props.text))}>
                {(word, index) => (
                    <>
                        <Show when={index() > 0}>
                            <wbr />
                        </Show>
                        {word}
                    </>
                )}
            </For>
        </span>
    );
}
