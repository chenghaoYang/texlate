// 一次能问多长。平时不出现；快写满时说还能写多少字，写过了头说多了多少。

import { Show } from "solid-js";
import { s } from "./strings";

/** 服务一次收下的问题最多这么多字，多了整句退回来 */
const LIMIT = 2000;
/** 只剩这么多时才说 */
const NEAR = 200;

const left = (question: string): number => LIMIT - [...question].length;

export const tooLong = (question: string): boolean => left(question) < 0;

export default function Room(props: {
    /** 输入框用它指到这句说明，读屏念输入框时一起念 */
    id: string;
    /** 真正要送出去的那句，指着图上一项时补上的话也算 */
    question: string;
}) {
    return (
        <Show when={left(props.question) < NEAR}>
            <small
                id={props.id}
                class="ask-room"
                data-over={tooLong(props.question) || undefined}
            >
                {s.room(left(props.question))}
            </small>
        </Show>
    );
}
