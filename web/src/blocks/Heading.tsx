// 一块的标题，写的是它的结论。放不下时先在分句处换行。

import { Show } from "solid-js";
import Title from "../ui/Title";

export default function Heading(props: { text: string; id?: string }) {
    return (
        <Show when={props.text}>
            <h3 id={props.id} class="ui-headline">
                <Title text={props.text} clauses />
            </h3>
        </Show>
    );
}
