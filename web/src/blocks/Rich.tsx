// 正文与行内文字的渲染：段落、列表、加粗、代码、公式与角标。

import type { Token, Tokens } from "marked";
import {
    createMemo,
    For,
    Match,
    onMount,
    Show,
    Switch,
    type JSX,
} from "solid-js";
import type { Cite } from "../api/client";
import { typeset } from "../text/typeset";
import CiteChip, { merged } from "./Cite";
import {
    decode,
    hasMarkup,
    mathHtml,
    parse,
    parseInline,
    tighten,
    type CiteToken,
    type MathToken,
} from "./prose";

function Formula(props: { token: MathToken }) {
    return (
        <span
            class="bk-math"
            classList={{ display: props.token.display }}
            // KaTeX 自己转义输入，且未开放 \href 等可执行命令
            // eslint-disable-next-line solid/no-innerhtml
            innerHTML={mathHtml(props.token.text, props.token.display)}
        />
    );
}

function Runs(props: {
    tokens: Token[] | undefined;
    cites: readonly Cite[];
}): JSX.Element {
    const inner = (token: Token) => (
        <Runs
            tokens={"tokens" in token ? token.tokens : undefined}
            cites={props.cites}
        />
    );
    return (
        <For each={props.tokens}>
            {(token) => (
                <Switch>
                    <Match when={token.type === "paragraph"}>
                        <p>{inner(token)}</p>
                    </Match>
                    <Match when={token.type === "heading"}>
                        <h3 class="ui-headline">{inner(token)}</h3>
                    </Match>
                    <Match when={token.type === "strong"}>
                        <strong>{inner(token)}</strong>
                    </Match>
                    <Match when={token.type === "em"}>
                        <em>{inner(token)}</em>
                    </Match>
                    <Match when={token.type === "del"}>
                        <del>{inner(token)}</del>
                    </Match>
                    <Match when={token.type === "codespan"}>
                        <code>{decode((token as Tokens.Codespan).text)}</code>
                    </Match>
                    <Match when={token.type === "code"}>
                        <pre>
                            <code>{(token as Tokens.Code).text}</code>
                        </pre>
                    </Match>
                    <Match when={token.type === "blockquote"}>
                        <blockquote>{inner(token)}</blockquote>
                    </Match>
                    <Match when={token.type === "list" && token}>
                        {(list) => (
                            <List
                                list={list() as Tokens.List}
                                cites={props.cites}
                            />
                        )}
                    </Match>
                    <Match when={token.type === "link"}>
                        <a
                            href={safeHref((token as Tokens.Link).href)}
                            target="_blank"
                            rel="noreferrer"
                        >
                            {inner(token)}
                        </a>
                    </Match>
                    <Match when={token.type === "br"}>
                        <br />
                    </Match>
                    <Match when={token.type === "math"}>
                        <Formula token={token as MathToken} />
                    </Match>
                    <Match when={token.type === "cite"}>
                        <Marks token={token as CiteToken} cites={props.cites} />
                    </Match>
                    <Match when={token.type === "html"}>
                        {/^<br\s*\/?>/i.test(token.raw) ? <br /> : ""}
                    </Match>
                    <Match when={"tokens" in token && token.tokens}>
                        {inner(token)}
                    </Match>
                    <Match when={"text" in token}>
                        {decode((token as Tokens.Text).text)}
                    </Match>
                </Switch>
            )}
        </For>
    );
}

const safeHref = (href: string): string | undefined =>
    /^https?:\/\//i.test(href) ? href : undefined;

function List(props: { list: Tokens.List; cites: readonly Cite[] }) {
    const items = () => (
        <For each={props.list.items}>
            {(item) => (
                <li>
                    <Runs tokens={item.tokens} cites={props.cites} />
                </li>
            )}
        </For>
    );
    return (
        <Show when={props.list.ordered} fallback={<ul>{items()}</ul>}>
            <ol start={props.list.start || 1}>{items()}</ol>
        </Show>
    );
}

/** [1] 换成页码标签；没有对应出处的照原样写出 */
function Marks(props: { token: CiteToken; cites: readonly Cite[] }) {
    const cites = () =>
        props.token.marks.flatMap((mark) => props.cites[mark - 1] ?? []);
    return (
        <Show when={cites().length} fallback={props.token.raw}>
            <For each={merged(cites())}>
                {(page) => <CiteChip cite={page} />}
            </For>
        </Show>
    );
}

/** 渲染后补一次中西间隙与标点挤压；文字变了就整段重建 */
function Settled(props: { class?: string; children: JSX.Element }) {
    let root!: HTMLDivElement;
    onMount(() => typeset(root));
    return (
        <div ref={(el) => (root = el)} class={props.class}>
            {props.children}
        </div>
    );
}

/** 成段的正文 */
export function Rich(props: {
    text: string;
    cites?: readonly Cite[];
    class?: string;
}) {
    return (
        <Show when={props.text} keyed>
            {(text) => (
                <Settled class={props.class}>
                    <Runs tokens={parse(text)} cites={props.cites ?? []} />
                </Settled>
            )}
        </Show>
    );
}

/** 一行说明里的加粗与公式；没有标记时就是普通文字 */
export function Inline(props: { text: string }) {
    const tokens = createMemo(() =>
        hasMarkup(props.text) ? parseInline(props.text) : undefined,
    );
    return (
        <Show when={tokens()} keyed fallback={tighten(props.text)}>
            {(list) => {
                let root!: HTMLSpanElement;
                onMount(() => typeset(root));
                return (
                    <span ref={(el) => (root = el)}>
                        <Runs tokens={list} cites={[]} />
                    </span>
                );
            }}
        </Show>
    );
}
