// 一块的标题，写的是它的结论。放不下时先在分句处换行。

import { Show } from "solid-js";
import Title from "../ui/Title";

/** 写成了一句话的，去掉末尾的句号；et al. 这样的缩写留着 */
const headline = (text: string): string =>
    text.trim().replace(/。$|(?<!\b(?:al|etc|vs))\.$/u, "");

export default function Heading(props: { text: string; id?: string }) {
    return (
        <Show when={props.text}>
            <h3 id={props.id} class="ui-headline">
                <Title text={headline(props.text)} clauses />
            </h3>
        </Show>
    );
}
