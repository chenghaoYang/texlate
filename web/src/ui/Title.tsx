// 标题与说明文字：按词断行，不把一个词拆到两行，最后一行也不会只剩一两个字。外层元素自己定
// 字体和行数。
// clauses 用于大标题：放不下时先在分句处换行，一句仍放不下才在句中换。
// 子元素（如出处标签）跟着最后一个词走，不会单独落到下一行。

import { children, createMemo, For, Show, type JSX } from "solid-js";
import {
    lastFew,
    needsGap,
    tidySpaces,
    titleClauses,
    titleWords,
} from "../text/typeset";

/** 标点后面，数字中间的连字符后面。WebKit 按词断行时在这些地方也肯断：左括号留在行尾，
    v1.5、pass@20 从中间分开，30% 后面的句号落到行首 */
const SEAM = /(?<=[^\p{L}\p{N}\s–-])(?=\S)|(?<=\d[–-])(?=\d)/u;
const OPEN = /^[（【《〈「『〔〖]$/;
/** 右括号紧跟着逗号、句号时，两个全角标点之间多出半个字的空 */
const LOOSE = /[）】》〉」』〕〗]\n[，。、；：！？]/;
/** 长过十四个字的连字符名字，如 Llama-3.1-70B-Instruct */
const LONG_NAME = /((?=[\p{L}\d.-]{15})[\p{L}\d.]+(?:-[\p{L}\d.]+)+)/u;

/** 长名字放不下时在连字符后面断，不从字母中间断 */
function Word(props: { text: string }) {
    return (
        <For each={props.text.split(LONG_NAME)}>
            {(part, index) => (
                <For each={index() % 2 ? part.split(/(?<=-)/) : [part]}>
                    {(piece, i) => (
                        <>
                            {i() > 0 && <wbr />}
                            <Whole text={piece} />
                        </>
                    )}
                </For>
            )}
        </For>
    );
}

/** 不该从中间断开的一段：会断的地方各放一个看不见的连接符。比整行还宽时照样断开，
    字不会被裁掉 */
function Whole(props: { text: string }) {
    const parts = () => props.text.split(SEAM);
    return (
        <For each={parts()}>
            {(part, index) => {
                const next = () => parts()[index() + 1] ?? "";
                const kind = () =>
                    index() === 0 && OPEN.test(part)
                        ? "ui-open"
                        : LOOSE.test(`${part}\n${next()}`) && "squeeze";
                return (
                    <>
                        <Show when={kind()} fallback={part}>
                            {(name) => <span class={name()}>{part}</span>}
                        </Show>
                        <Show when={next()}>
                            <span
                                class="ui-join"
                                classList={{ "gap-e": needsGap(part, next()) }}
                            />
                        </Show>
                    </>
                );
            }}
        </For>
    );
}

/** 一串不该拆开的小段，只在段与段之间换行。末尾 last 段之间也不换；tail 跟着最后两个字走 */
export function Words(props: {
    words: string[];
    last?: number;
    tail?: JSX.Element;
}) {
    return (
        <For each={props.words}>
            {(word, index) => {
                const next = () => props.words[index() + 1];
                const tail = () => next() === undefined && props.tail;
                const text = () => (
                    <Word text={tail() ? word.slice(0, -2) : word} />
                );
                return (
                    <>
                        <Show
                            when={
                                index() > 0 &&
                                index() <=
                                    props.words.length - (props.last ?? 1)
                            }
                        >
                            <wbr />
                        </Show>
                        {/* 断点会让浏览器漏掉中西间隙，这里自己给。放在前一个词的末尾，换行后行首不留空 */}
                        <Show
                            when={needsGap(word, next() ?? "")}
                            fallback={text()}
                        >
                            <span class="gap-e">{text()}</span>
                        </Show>
                        <Show when={tail()}>
                            <span class="ui-last">
                                <Word text={word.slice(-2)} />
                                {tail()}
                            </span>
                        </Show>
                    </>
                );
            }}
        </For>
    );
}

export default function Title(props: {
    text: string;
    clauses?: boolean;
    children?: JSX.Element;
}) {
    const text = () => tidySpaces(props.text);
    const tail = children(() => props.children);
    const words = createMemo(() => titleWords(text()));
    /** 换行写的标题照样换行，每行各自分句 */
    const lines = createMemo(() =>
        text()
            .split(/\s*\n\s*/)
            .map(titleClauses),
    );
    const last = () => lines().at(-1)!.at(-1);
    return (
        <span class="ui-words">
            <Show
                when={props.clauses}
                fallback={
                    <Words
                        words={words()}
                        last={lastFew(words())}
                        tail={tail()}
                    />
                }
            >
                <For each={lines()}>
                    {(clauses, line) => (
                        <>
                            {line() > 0 && <br />}
                            <For each={clauses}>
                                {(words) => (
                                    <span class="ui-clause">
                                        <span>
                                            <Words
                                                words={words}
                                                tail={
                                                    words === last()
                                                        ? tail()
                                                        : undefined
                                                }
                                            />
                                        </span>
                                    </span>
                                )}
                            </For>
                        </>
                    )}
                </For>
            </Show>
        </span>
    );
}
