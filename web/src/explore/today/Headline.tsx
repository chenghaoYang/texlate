// Headline —— 故事的题目。开头是论文自己的名字时，名字独占一行、写大一级，
// 后面那句说它做了什么的话小一级，一眼分得出哪里是名字。

import { For, Show } from "solid-js";
import type { PaperCard, Story } from "../../api/client";
import Title from "../../ui/Title";
import { splitName } from "./names";

export default function Headline(props: {
    story: Story;
    papers: readonly PaperCard[];
}) {
    return (
        <Show
            when={splitName(props.story.title, props.papers)}
            fallback={<Title text={props.story.title} clauses />}
        >
            {(parts) => (
                <>
                    {/* DeepSeek-R1 这样的名字不从连字符处断开 */}
                    <span class="story-name">
                        <For each={parts().name.split(" ")}>
                            {(word, i) => (
                                <>
                                    {i() > 0 && " "}
                                    <span class="ui-whole">{word}</span>
                                </>
                            )}
                        </For>
                    </span>
                    <Show when={parts().rest}>
                        {(rest) => (
                            <span class="story-rest">
                                <Title text={rest()} clauses />
                            </span>
                        )}
                    </Show>
                </>
            )}
        </Show>
    );
}
