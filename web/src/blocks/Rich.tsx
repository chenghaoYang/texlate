// 正文与行内文字的渲染：段落、列表、加粗、代码、公式与角标。

import type { Token, Tokens } from "marked";
import {
    createContext,
    createMemo,
    For,
    Match,
    Show,
    Switch,
    useContext,
    type JSX,
} from "solid-js";
import type { Cite } from "../api/client";
import { titleWords, typeset } from "../text/typeset";
import { Words } from "../ui/Title";
import { foundIn, pagesOf, type Backed } from "./backing";
import CiteChip from "./Cite";
import { useBlocks, type Naming } from "./context";
import { keepEven } from "./even";
import { fitFormula } from "./fit";
import {
    arrange,
    closed,
    decode,
    hasMarkup,
    langOf,
    marksIn,
    mathHtml,
    parse,
    parseInline,
    punctuated,
    seat,
    signed,
    text,
    tighten,
    type CiteToken,
    type KeepToken,
    type LeadToken,
    type MathToken,
} from "./prose";

function Formula(props: { tex: string }) {
    return (
        <span
            // KaTeX 自己转义输入，且未开放 \href 等可执行命令
            // eslint-disable-next-line solid/no-innerhtml
            innerHTML={mathHtml(props.tex)}
        />
    );
}

/** 独占一行的公式 */
function Display(props: { tex: string }) {
    let root!: HTMLSpanElement;
    fitFormula(() => root);
    return (
        <span
            ref={(el) => (root = el)}
            class="bk-display bk-slide"
            // eslint-disable-next-line solid/no-innerhtml
            innerHTML={mathHtml(props.tex, true)}
        />
    );
}

function Runs(props: {
    tokens: Token[] | undefined;
    /** 文字只在词与词之间换行 */
    words?: boolean;
}): JSX.Element {
    const inner = (token: Token) => (
        <Runs
            tokens={"tokens" in token ? token.tokens : undefined}
            words={props.words}
        />
    );
    const written = (token: Token) => {
        const text = decode((token as Tokens.Text).text);
        return props.words ? <Words words={titleWords(text)} /> : text;
    };
    return (
        <For each={props.tokens}>
            {(token) => (
                <Switch>
                    <Match when={token.type === "paragraph"}>
                        <p ref={keepEven} lang={langOf(token.raw)}>
                            {inner(token)}
                        </p>
                    </Match>
                    <Match when={token.type === "heading" && token}>
                        {(heading) => (
                            <h3 class="ui-headline bk-words">
                                <Runs
                                    tokens={
                                        (heading() as Tokens.Heading).tokens
                                    }
                                    words
                                />
                            </h3>
                        )}
                    </Match>
                    <Match when={token.type === "lead"}>
                        <strong
                            class="bk-lead"
                            classList={{ hollow: (token as LeadToken).hollow }}
                        >
                            {inner(token)}
                        </strong>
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
                        <Fenced code={token as Tokens.Code} />
                    </Match>
                    {/* 对照表另有一种块。写在正文里的照原样列出，字不能丢 */}
                    <Match when={token.type === "table"}>
                        <pre>{token.raw}</pre>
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
                            {token.raw === (token as Tokens.Link).href
                                ? bareUrl(token.raw)
                                : inner(token)}
                        </a>
                    </Match>
                    <Match when={token.type === "br"}>
                        <br />
                    </Match>
                    <Match when={token.type === "math"}>
                        {(token as MathToken).display ? (
                            <Display tex={(token as MathToken).text} />
                        ) : (
                            <Formula tex={(token as MathToken).text} />
                        )}
                    </Match>
                    <Match when={token.type === "cite"}>
                        <Marks token={token as CiteToken} />
                    </Match>
                    <Match when={token.type === "keep"}>
                        <Marks
                            token={(token as KeepToken).cite}
                            word={inner(token)}
                            tight={(token as KeepToken).tight}
                        />
                    </Match>
                    <Match when={token.type === "whole"}>
                        <span>
                            <span class="bk-keep">{inner(token)}</span>
                        </span>
                    </Match>
                    <Match when={token.type === "gap"}>
                        <span class="bk-gap"> </span>
                    </Match>
                    <Match when={token.type === "squeeze"}>
                        <span class="squeeze">{token.raw}</span>
                    </Match>
                    <Match when={token.type === "open"}>
                        <span class="bk-open">{token.raw}</span>
                    </Match>
                    <Match when={token.type === "html"}>
                        {/^<br\s*\/?>/i.test(token.raw) ? <br /> : ""}
                    </Match>
                    <Match when={"tokens" in token && token.tokens}>
                        {inner(token)}
                    </Match>
                    <Match when={"text" in token}>{written(token)}</Match>
                </Switch>
            )}
        </For>
    );
}

function Fenced(props: { code: Tokens.Code }) {
    const blocks = useBlocks();
    return (
        <Show
            when={blocks().fenced?.[props.code.lang ?? ""]}
            keyed
            fallback={
                <pre>
                    <code class="bk-slide">{props.code.text}</code>
                </pre>
            }
        >
            {(Drawn) => <Drawn text={props.code.text} />}
        </Show>
    );
}

const safeHref = (href: string): string | undefined =>
    /^https?:\/\//i.test(href) ? href : undefined;
/** 直接写在正文里的网址，不写协议 */
const bareUrl = (href: string): string =>
    href.replace(/^https?:\/\/(?:www\.)?/i, "");

function List(props: { list: Tokens.List }) {
    const items = () => (
        <For each={props.list.items}>
            {(item) => (
                <li lang={langOf(item.raw)}>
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
type Pages = (Backed & Naming)[];

/** 每个角标落到哪几页。这句话自己说清了是哪篇，或者上一处说的就是它，都不再写论文的名字 */
export function resolve(
    tokens: readonly Token[],
    cites: readonly Cite[],
): Map<CiteToken, Pages> {
    let last: string | undefined;
    return new Map(
        marksIn(tokens).map(({ mark, beside, says }) => {
            const all = mark.marks.flatMap((number) => cites[number - 1] ?? []);
            const pages = pagesOf(all).map((page) => {
                const { paper, found } = page[0];
                const named = paper !== last;
                if (found) last = paper;
                return { cites: page, says, named, beside };
            });
            return [mark, pages];
        }),
    );
}

const Sources = createContext<Map<CiteToken, Pages>>(new Map());

/** [1] 换成页码标签；没有对应出处的照原样写出。第一个标签和前面的词、最后一个和后面的标点
 *  各写在同一行 */
function Marks(props: {
    token: CiteToken;
    word?: JSX.Element;
    tight?: boolean;
}) {
    const sources = useContext(Sources);
    const pages = () => sources.get(props.token) ?? [];
    const after = (last: boolean) => (last ? props.token.after : "");
    return (
        <>
            <span>
                <span class="bk-keep">
                    {props.word}
                    <Show when={pages()[0]} keyed fallback={props.token.raw}>
                        {({ cites, ...rest }) => (
                            <CiteChip
                                cite={cites}
                                {...rest}
                                tight={props.tight}
                            />
                        )}
                    </Show>
                    {after(pages().length < 2)}
                </span>
            </span>
            <For each={pages().slice(1)}>
                {({ cites, ...rest }, i) => (
                    <>
                        {" "}
                        <span>
                            <span class="bk-keep">
                                <CiteChip cite={cites} {...rest} tight />
                                {after(i() === pages().length - 2)}
                            </span>
                        </span>
                    </>
                )}
            </For>
        </>
    );
}

/**
 * 补上中西间隙、收掉挤在一起的标点；文字变了就整段重建。
 * 要在摆上页面以前做：先排过一次再改，WebKit 会把公式留在改之前的位置，压在后面的字上。
 */
function settled(line: JSX.Element): JSX.Element {
    typeset(line as HTMLElement);
    return line;
}

/** 成段的正文 */
export function Rich(props: {
    text: string;
    /** 正文里的 [1]、[2] 指的出处 */
    cites?: readonly Cite[];
    /** 整段话的出处，跟在末尾 */
    cite?: Cite | null;
    class?: string;
}) {
    return (
        <Show when={props.text} keyed>
            {(text) => {
                const cites = [props.cites ?? [], props.cite ?? []].flat();
                const written = punctuated(parse(text), ({ marks }) =>
                    marks.some((number) => cites[number - 1]),
                );
                const tokens = arrange(
                    props.cite ? signed(written, cites.length) : written,
                );
                return (
                    <Sources.Provider value={resolve(tokens, cites)}>
                        {settled(
                            <div class={props.class}>
                                <Runs tokens={tokens} />
                            </div>,
                        )}
                    </Sources.Provider>
                );
            }}
        </Show>
    );
}

/** 比这长的说明当正文排，按字换行 */
const SHORT = 32;

interface InlineProps extends Naming, Pick<Backed, "about"> {
    text: string;
    cite?: Cite | readonly Cite[] | null;
}

/** 一行说明：可以有加粗与公式，末尾可以跟着出处。短的按词换行，不把一个词拆到两行 */
export function Inline(props: InlineProps) {
    const cites = createMemo(() => foundIn([props.cite ?? []].flat()));
    const short = () => props.text.length <= SHORT;
    const parts = createMemo(() => {
        const tokens = hasMarkup(props.text)
            ? arrange(parseInline(props.text))
            : [text(tighten(props.text))];
        if (cites().length) return seat(tokens);
        return [short() ? tokens : closed(tokens), undefined] as const;
    });
    return (
        <Show when={props.text || cites().length ? parts() : undefined} keyed>
            {([rest, word]) =>
                settled(
                    <span classList={{ "bk-words": short() }}>
                        <Runs tokens={rest} words={short()} />
                        <Show when={word}>
                            {(word) => (
                                <span>
                                    <span class="bk-keep">
                                        <Runs tokens={word().tokens} />
                                        <CiteChip
                                            cite={cites()}
                                            about={props.about}
                                            of={props.of}
                                            named={props.named}
                                            beside={[
                                                props.text,
                                                ...(props.beside ?? []),
                                            ]}
                                            tight={word().tight}
                                        />
                                    </span>
                                </span>
                            )}
                        </Show>
                    </span>,
                )
            }
        </Show>
    );
}
