// 标题文字：按词断行，不把一个词拆到两行。外层元素自己定字体和行数。
// clauses 用于大标题：放不下时先在分句处换行，一句仍放不下才在句中换。
// 子元素（如出处标签）跟着最后一个词走，不会单独落到下一行。

import { children, createMemo, For, Show, type JSX } from "solid-js";
import {
    needsGap,
    tidySpaces,
    titleClauses,
    titleWords,
} from "../text/typeset";

const STOP = "[，。、；：！？]?";
/** 数字连同正负号、单位；中间夹着小数点、千分位、比号的几段算一个：3,611、88.0%±2.9% */
const DIGITS = String.raw`\d[\w%‰×°]*`;
/** 按词断行时 WebKit 在任何标点后面都肯断：16.1% 会断成“16.”和“1%”，1/100、3-5、pass@20
    会从符号处分开，左括号会留在行尾。这里把它们收成一段；名字后面的版本号也跟着名字走 */
const WHOLE = new RegExp(
    `(${[
        String.raw`[+−±~≈<>≤≥=$¥€]?[\w.-]*${DIGITS}(?:[.,:±/–-][+−]?${DIGITS})+(?:-\w+)*${STOP}`,
        String.raw`(?<!\w)\w{1,2}(?:[./&]\w{1,2})+(?!\w)\.?${STOP}`,
        String.raw`[\w.]+@[\w.%]+${STOP}`,
        String.raw`[A-Z][\w-]* \d+(?:\.\d+)*(?![\w%])${STOP}`,
        String.raw`[(\[][\w.,%+-]{1,14}[)\]]?(?:[,.;:]|${STOP})`,
        String.raw`[“‘]\S{1,12}`,
        String.raw`[（【《〈「『〔〖]\S{1,3}[）】》〉」』〕〗]?${STOP}`,
        String.raw`\S{1,4}[”’）】》〉」』〕〗]${STOP}`,
    ].join("|")})`,
);
const OPEN = /^[（【《〈「『〔〖]/;
/** 长过十四个字的连字符名字，如 Llama-3.1-70B-Instruct */
const LONG_NAME = /((?=[\p{L}\d.-]{15})[\p{L}\d.]+(?:-[\p{L}\d.]+)+)/u;

/** 长名字放不下时在连字符后面断，不从字母中间断 */
function Word(props: { text: string }) {
    return (
        <For each={props.text.split(LONG_NAME)}>
            {(part, index) => (
                <Show when={index() % 2} fallback={<Pieces text={part} />}>
                    <For each={part.split(/(?<=-)/)}>
                        {(piece, i) => (
                            <>
                                {i() > 0 && <wbr />}
                                <Pieces text={piece} />
                            </>
                        )}
                    </For>
                </Show>
            )}
        </For>
    );
}

function Pieces(props: { text: string }) {
    const parts = () => props.text.split(WHOLE);
    return (
        <For each={parts()}>
            {(part, index) => (
                <Show when={index() % 2} fallback={part}>
                    {/* 与汉字的间隙自己给：WebKit 量宽度时漏算这一处，分句会窄几个像素，多折一行 */}
                    <span
                        class="ui-whole"
                        classList={{
                            "ui-open": OPEN.test(part),
                            "gap-s": needsGap(parts()[index() - 1], part),
                            "gap-e": needsGap(part, parts()[index() + 1]),
                        }}
                    >
                        {part}
                    </span>
                </Show>
            )}
        </For>
    );
}

/** 最后一个词和跟在后面的东西。整句外文是没切开的一段，从末一个空格分开 */
function Last(props: { word: string; tail: JSX.Element }) {
    const cut = () => props.word.lastIndexOf(" ") + 1;
    return (
        <>
            <Word text={props.word.slice(0, cut())} />
            <span class="ui-last">
                <Word text={props.word.slice(cut())} />
                {props.tail}
            </span>
        </>
    );
}

/** 一串不该拆开的小段，只在段与段之间换行 */
export function Words(props: { words: string[]; tail?: JSX.Element }) {
    return (
        <For each={props.words}>
            {(word, index) => (
                <>
                    {index() > 0 && <wbr />}
                    {/* 断点会让浏览器漏掉中西间隙，这里自己给。放在前一个词的末尾，换行后行首不留空 */}
                    <Show
                        when={needsGap(word, props.words[index() + 1] ?? "")}
                        fallback={
                            <Show
                                when={
                                    index() === props.words.length - 1 &&
                                    props.tail
                                }
                                fallback={<Word text={word} />}
                            >
                                {(tail) => <Last word={word} tail={tail()} />}
                            </Show>
                        }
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

export default function Title(props: {
    text: string;
    clauses?: boolean;
    children?: JSX.Element;
}) {
    const text = () => tidySpaces(props.text);
    const tail = children(() => props.children);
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
                fallback={<Words words={titleWords(text())} tail={tail()} />}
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
