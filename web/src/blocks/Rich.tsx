// 正文与行内文字的渲染：段落、列表、加粗、代码、公式与角标。

import type { Token, Tokens } from "marked";
import {
    createContext,
    createMemo,
    For,
    Match,
    onMount,
    Show,
    Switch,
    useContext,
    type JSX,
} from "solid-js";
import type { Cite } from "../api/client";
import { typeset } from "../text/typeset";
import CiteChip, { merged } from "./Cite";
import {
    decode,
    hasMarkup,
    marksIn,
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

function Runs(props: { tokens: Token[] | undefined }): JSX.Element {
    const inner = (token: Token) => (
        <Runs tokens={"tokens" in token ? token.tokens : undefined} />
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
                        {(list) => <List list={list() as Tokens.List} />}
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
                        <Marks token={token as CiteToken} />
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

function List(props: { list: Tokens.List }) {
    const items = () => (
        <For each={props.list.items}>
            {(item) => (
                <li>
                    <Runs tokens={item.tokens} />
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

/** 一个角标指的几页；同一页的引文合成一处 */
type Pages = { cites: Cite[]; named: boolean }[];

/** 每个角标落到哪几页。上一处说的已经是同一篇论文时，不再写它的名字 */
export function resolve(
    tokens: readonly Token[],
    cites: readonly Cite[],
): Map<CiteToken, Pages> {
    let last: string | undefined;
    return new Map(
        marksIn(tokens).map((token) => [
            token,
            merged(token.marks.flatMap((mark) => cites[mark - 1] ?? [])).map(
                (page) => {
                    const { paper, found } = page[0];
                    const named = paper !== last;
                    if (found) last = paper;
                    return { cites: page, named };
                },
            ),
        ]),
    );
}

const Sources = createContext<Map<CiteToken, Pages>>(new Map());

/** [1] 换成页码标签；没有对应出处的照原样写出 */
function Marks(props: { token: CiteToken }) {
    const sources = useContext(Sources);
    const pages = () => sources.get(props.token) ?? [];
    return (
        <Show when={pages().length} fallback={props.token.raw}>
            <For each={pages()}>
                {(page) => <CiteChip cite={page.cites} named={page.named} />}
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
            {(text) => {
                const tokens = parse(text);
                return (
                    <Sources.Provider
                        value={resolve(tokens, props.cites ?? [])}
                    >
                        <Settled class={props.class}>
                            <Runs tokens={tokens} />
                        </Settled>
                    </Sources.Provider>
                );
            }}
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
                        <Runs tokens={list} />
                    </span>
                );
            }}
        </Show>
    );
}
