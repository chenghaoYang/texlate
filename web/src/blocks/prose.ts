// 正文的 Markdown：借 marked 切词，渲染成 Solid 元素，不经过 HTML 字符串。
// 在标准语法之外认 $公式$ 与 [1] 角标，也认紧挨着中文的加粗。

import katex from "katex";
import "katex/dist/katex.min.css";
import {
    Marked,
    type Token,
    type TokenizerExtension,
    type Tokens,
} from "marked";
import { keepUnits, titleWords } from "../text/typeset";

export interface MathToken {
    type: "math";
    raw: string;
    text: string;
    display: boolean;
}
export interface CiteToken {
    type: "cite";
    raw: string;
    marks: number[];
    /** 紧跟在后面的标点，和标签写在同一行，免得落到下一行开头 */
    after?: string;
}
/** 角标和它前面的那个词，写在同一行里 */
export interface KeepToken extends Seat {
    type: "keep";
    raw: string;
    cite: CiteToken;
}
/** 出处标签前面的那个词 */
export interface Seat {
    tokens: Token[];
    /** 词尾是全角标点，右边本来就空着，标签直接贴上去，不再加空格 */
    tight: boolean;
}

const innerOf = (token: Token): Token[] | undefined =>
    token.type === "list"
        ? (token as Tokens.List).items
        : "tokens" in token
          ? token.tokens
          : undefined;

/** 这些里面的字自成一段 */
const BLOCKS = /^(?:paragraph|heading|list_item|blockquote)$/;
/** 一句话到这里为止；小数点和 e.g. 里的点不算 */
const STOP = /[。！？；;\n]|[.!?](?=\s)/;

interface Placed {
    mark: CiteToken;
    /** 写在它旁边的字：这一段的小标题，以及从上一个角标到它的那些 */
    beside: string[];
    /** 它跟着的那句话 */
    says: string;
}

/** 正文里的角标，按阅读的先后 */
export function marksIn(tokens: readonly Token[]): Placed[] {
    const found: Placed[] = [];
    let lead = "";
    let words = "";
    const walk = (list: readonly Token[]) => {
        for (const token of list) {
            if (BLOCKS.test(token.type)) lead = words = "";
            if (token.type === "lead") lead = token.raw;
            const inner = innerOf(token);
            if (inner) walk(inner);
            else if ("text" in token) words += token.text;
            const mark =
                token.type === "keep" ? (token as KeepToken).cite : token;
            if (mark.type !== "cite") continue;
            found.push({
                mark: mark as CiteToken,
                beside: [lead, words],
                says: words.split(STOP).findLast((part) => part.trim()) ?? "",
            });
            words = "";
        }
    };
    walk(tokens);
    return found;
}

/** 照原样写出这段 Markdown，只把角标换掉。代码和公式里的方括号不是角标，不会动 */
export function withMarks(
    source: string,
    tokens: readonly Token[],
    write: (mark: CiteToken) => string,
): string {
    let out = "";
    let at = 0;
    const walk = (list: readonly Token[]) => {
        for (const token of list) {
            const inner = innerOf(token);
            if (inner) {
                walk(inner);
                continue;
            }
            const from = source.indexOf(token.raw, at);
            // 缩进的几行在切词时去掉了缩进，对不上就留着原文，接着找下一处
            if (from < 0) continue;
            out += source.slice(at, from);
            out +=
                token.type === "cite" ? write(token as CiteToken) : token.raw;
            at = from + token.raw.length;
        }
    };
    walk(tokens);
    return out + source.slice(at);
}

const seek = (pattern: RegExp) => (src: string) => {
    const at = src.search(pattern);
    return at < 0 ? undefined : at;
};

const math: TokenizerExtension = {
    name: "math",
    level: "inline",
    start: seek(/\$|\\[([]/),
    tokenizer(src) {
        const block =
            /^\$\$([\s\S]+?)\$\$/.exec(src) ?? /^\\\[([\s\S]+?)\\\]/.exec(src);
        // 「$5 和 $6」是价钱：公式的两个美元符号内侧不留空格
        const inline =
            /^\$(?!\s)((?:\\[\s\S]|[^$\\])+?)(?<!\s)\$(?!\d)/.exec(src) ??
            /^\\\((.+?)\\\)/.exec(src);
        const found = block ?? inline;
        return found
            ? {
                  type: "math",
                  raw: found[0],
                  text: found[1].trim(),
                  display: !!block,
              }
            : undefined;
    },
};

const cite: TokenizerExtension = {
    name: "cite",
    level: "inline",
    start: seek(/\[\d/),
    tokenizer(src) {
        // 紧挨着的 [2][3] 当作一处
        const found =
            /^\[\d{1,2}(?:(?:\s*[,，、]\s*|\]\s*\[)\d{1,2})*\](?![(:])/.exec(
                src,
            );
        return found
            ? {
                  type: "cite",
                  raw: found[0],
                  marks: (found[0].match(/\d+/g) ?? []).map(Number),
              }
            : undefined;
    },
};

/** 标准语法里「**结论。**后文」不算加粗：收尾的星号前是标点、后面又没有空格。
 *  中文里这样写很平常，这里只要求星号内侧不是空格 */
const strong: TokenizerExtension = {
    name: "strong",
    level: "inline",
    start: seek(/\*\*/),
    tokenizer(src) {
        const found =
            /^\*\*(?![\s*])((?:\\[\s\S]|[^\\])*?[^\s*\\])\*\*(?!\*)/.exec(src);
        return found
            ? {
                  type: "strong",
                  raw: found[0],
                  text: found[1],
                  tokens: this.lexer.inlineTokens(found[1]),
              }
            : undefined;
    },
};

/** 只管样式的标签，不写出来 */
const STYLING =
    /^<\/?(?:b|br|center|div|em|font|i|p|small|span|strong|sub|sup|u)(?:\s+[\w-]+=(?:"[^"]*"|'[^']*'))*\s*\/?>/i;

const markdown = new Marked();
markdown.use({
    extensions: [math, cite, strong],
    tokenizer: {
        // 其余的尖括号都是正文，如 <think>、<image>、Vec<T>，照原样当文字写出来
        html: () => undefined,
        tag(src) {
            const raw = STYLING.exec(src)?.[0];
            if (!raw) return undefined;
            const flags = { block: false, inLink: false, inRawBlock: false };
            return { type: "html", raw, text: raw, ...flags };
        },
    },
});

/** 整段外文要标明语言，字体、行高与断词都按它来 */
export const langOf = (text: string): "en" | undefined =>
    /\p{Script=Han}/u.test(text) ? undefined : "en";

const EAST = "\\p{Script=Han}，。、；：？！（）【】《》〈〉「」『』";
const WEST = "\\p{Script=Latin}\\p{Script=Greek}\\p{Nd}“”";
const loose = (west: string) =>
    new RegExp(
        `(?<=[${EAST}]) +(?=[${EAST}${WEST}])|(?<=[${west}]) +(?=[${EAST}])`,
        "gu",
    );
/** 中文与中文、中文与西文之间手打的空格；该有的间隙由排版给 */
const LOOSE = loose(WEST);
/** 百分号后面的间隙浏览器不给，要等 typeset 来补，所以只在成段的文字里收 */
const LOOSE_UNITS = loose(`${WEST}%‰°℃`);
export const tighten = (text: string): string =>
    keepUnits(text.replace(LOOSE, ""));

/** 空格常落在加粗、公式的边上，所以把一段的文字连起来看，再各自改回去 */
function tightenAll(tokens: Token[]): Token[] {
    const leaves: { token: Tokens.Text; from: number }[] = [];
    let whole = "";
    const walk = (list: Token[]) => {
        for (const token of list) {
            const inner = innerOf(token);
            if (inner) {
                if (BLOCKS.test(token.type)) whole += "\n";
                walk(inner);
            } else if (token.type === "text") {
                leaves.push({
                    token: token as Tokens.Text,
                    from: whole.length,
                });
                whole += (token as Tokens.Text).text;
            } else if (token.type === "math" || token.type === "codespan") {
                whole += /^[-+\d.,]+$/.test((token as MathToken).text)
                    ? "0"
                    : "x";
            } else whole += "\n";
        }
    };
    walk(tokens);
    whole = keepUnits(whole);
    const cuts = [...whole.matchAll(LOOSE_UNITS)].map(
        (hit) => [hit.index, hit.index + hit[0].length] as const,
    );
    for (const { token, from } of leaves)
        token.text = [
            ...whole
                .slice(from, from + token.text.length)
                .matchAll(/ +|[^ ]+/g),
        ]
            .filter(
                (run) =>
                    !cuts.some(
                        ([a, b]) =>
                            a <= from + run.index && from + run.index < b,
                    ),
            )
            .join("");
    return tokens;
}
const STOPS = "，。、；：？！）」』》”’.,;:!?)\\]";
const ALL_STOPS = new RegExp(`[${STOPS}]`, "gu");
const ONLY_STOPS = new RegExp(`^[${STOPS}]*$`, "u");
const LEADING_STOPS = new RegExp(`^[${STOPS}…]+`, "u");
const ENDS_HAN = new RegExp(`\\p{Script=Han}[${STOPS}]*$`, "u");
/** 左括号的左半边是空的 */
const OPENS = /^[（【《〈「『〔〖]/u;
/** 句末的一个西文词，连同后面的标点。用不换行空格连着的数和单位算一个词 */
const WEST_WORD = new RegExp(
    `[^ \\n\\p{Script=Han}${STOPS}](?:[^ \\n\\p{Script=Han}]*[^ \\n\\p{Script=Han}${STOPS}])?[${STOPS}]*$`,
    "u",
);
/** 比这更长的词自己就可能要换行，不去绑它 */
const LONGEST = 14;

/** 句末的一个词，连同后面的标点。只有一个字时往前再带一个词 */
function tailOf(whole: string): string {
    if (!ENDS_HAN.test(whole)) {
        const word = WEST_WORD.exec(whole)?.[0] ?? "";
        return word.length > LONGEST ? "" : word;
    }
    const words = titleWords(whole.slice(-2 * LONGEST));
    const last = words.pop() ?? "";
    const more =
        last.replace(ALL_STOPS, "").length < 2
            ? (words.pop() ?? "") + last
            : last;
    return more.length > LONGEST ? last : more;
}

export const text = (value: string): Token => ({
    type: "text",
    raw: value,
    text: value,
});

/** 拆下最后一个词，好让出处标签跟着它换行；拆不了时后一半是空的 */
export function lastWord(tokens: Token[]): [Token[], Token[]] {
    const last = tokens.at(-1);
    if (!last) return [tokens, []];
    const before = tokens.slice(0, -1);
    if (last.type === "text") {
        const whole = (last as Tokens.Text).text.trimEnd();
        if (ONLY_STOPS.test(whole)) {
            const [rest, tail] = lastWord(before);
            return tail.length ? [rest, [...tail, text(whole)]] : [tokens, []];
        }
        const tail = tailOf(whole);
        return tail
            ? [[...before, text(whole.slice(0, -tail.length))], [text(tail)]]
            : [tokens, []];
    }
    if (last.type === "whole") return [before, innerOf(last) ?? []];
    if (/^(?:strong|em|del)$/.test(last.type)) {
        const [rest, tail] = lastWord(innerOf(last) ?? []);
        if (!tail.length) return [tokens, []];
        return [
            [...before, { ...last, tokens: rest }],
            [{ ...last, tokens: tail }],
        ];
    }
    return /^(?:codespan|math)$/.test(last.type) && last.raw.length <= LONGEST
        ? [before, [last]]
        : [tokens, []];
}

/** 词尾的几个标点，右半边都是空的 */
const HOLLOW = /[，。、；：？）】》〉」』〕〗]+$/u;

/** 词尾的全角标点收掉右边的空，标签才离它所属的那句近 */
function tuck(tokens: Token[]): Seat {
    const last = tokens.at(-1);
    if (!last) return { tokens, tight: false };
    const before = tokens.slice(0, -1);
    if (last.type !== "text") {
        const inside = innerOf(last);
        if (!inside) return { tokens, tight: false };
        const inner = tuck(inside);
        return {
            tokens: [...before, { ...last, tokens: inner.tokens }],
            tight: inner.tight,
        };
    }
    const { text: whole } = last as Tokens.Text;
    const marks = HOLLOW.exec(whole)?.[0];
    // 感叹号在字身正中，右边的空刚好当间隔
    if (!marks) return { tokens, tight: whole.endsWith("！") };
    return {
        tokens: [
            ...before,
            text(whole.slice(0, -marks.length)),
            ...Array.from(marks, (mark) => ({
                type: "squeeze",
                raw: mark,
                text: mark,
            })),
        ],
        tight: true,
    };
}

/** 给跟在后面的出处标签让出位置：前一半照常排，后一半和标签写在同一行 */
export function seat(tokens: Token[]): [Token[], Seat] {
    const [rest, word] = lastWord(tokens);
    return [rest, tuck(word)];
}

/** 中文段落的最后一个词不拆开，免得末行只剩一个字；西文由 text-wrap: pretty 管 */
export function closed(tokens: Token[]): Token[] {
    if (chipAt(tokens.at(-1))) return tokens;
    const [rest, tail] = lastWord(tokens);
    return tail.length && !langOf(tail[0].raw)
        ? [...rest, { type: "whole", raw: "", tokens: tail }]
        : tokens;
}

/** 这一段末尾的出处标签，加粗里面的也算 */
const chipAt = (token: Token | undefined): CiteToken | undefined => {
    if (token?.type === "cite") return token as CiteToken;
    if (token?.type === "keep") return (token as KeepToken).cite;
    return token && /^(?:strong|em|del|link)$/.test(token.type)
        ? chipAt(innerOf(token)?.at(-1))
        : undefined;
};

/** 收住一句话、半句话的标点 */
const CLOSING = /^\s*([，。、；：？！…,.;:!?]+)/u;

/** 标点紧跟它的句子，出处标签排在标点后面：「……[1]。」排成「……。[1]」。没有出处的
 *  角标只是正文里的几个字，不动 */
export function punctuated(
    tokens: Token[],
    sourced: (mark: CiteToken) => boolean,
): Token[] {
    const out: Token[] = [];
    for (const given of tokens) {
        const inner = innerOf(given);
        const token = inner
            ? withInner(given, punctuated(inner, sourced))
            : given;
        const stops =
            token.type === "text" && CLOSING.exec((token as Tokens.Text).text);
        const mark = stops && liftMark(out, sourced);
        if (!mark) {
            out.push(token);
            continue;
        }
        const before = out.at(-1);
        if (before?.type === "text")
            out[out.length - 1] = {
                ...before,
                text: (before as Tokens.Text).text.trimEnd() + stops[1],
            };
        else out.push(text(stops[1]));
        out.push(mark);
        const rest = (token as Tokens.Text).text.slice(stops[0].length);
        if (rest) out.push(text(rest));
    }
    return out;
}

const withInner = (token: Token, tokens: Token[]): Token =>
    token.type === "list"
        ? { ...token, items: tokens as Tokens.ListItem[] }
        : { ...token, tokens };

/** 取下末尾的角标。写在加粗里面的也取出来，标点才不会跟着变粗 */
function liftMark(
    tokens: Token[],
    sourced: (mark: CiteToken) => boolean,
): CiteToken | undefined {
    const last = tokens.at(-1);
    if (!last) return undefined;
    if (last.type === "cite")
        return sourced(last as CiteToken)
            ? (tokens.pop() as CiteToken)
            : undefined;
    if (!/^(?:strong|em|del)$/.test(last.type)) return undefined;
    const inner = [...innerOf(last)!];
    const mark = liftMark(inner, sourced);
    if (mark) tokens[tokens.length - 1] = withInner(last, inner);
    return mark;
}

/** 比这长的整段加粗是在强调，不是小标题 */
const HEADING = 30;

/** 只有一句加粗的段落是小标题 */
function titled(token: Token): Token {
    const [only, ...rest] = innerOf(token) ?? [];
    return token.type === "paragraph" &&
        only?.type === "strong" &&
        !rest.length &&
        only.raw.length <= HEADING &&
        !/[。！？；!?;]\**$/u.test(only.raw)
        ? { ...token, type: "heading", tokens: innerOf(only) }
        : token;
}

/** 段首加粗的几个字后面留了空格，如「**怎么做** 先……」，是写在段里的小标题，和正文隔开 */
export interface LeadToken {
    type: "lead";
    raw: string;
    tokens: Token[];
    /** 以书名号之类收尾，右边本来就空着半个字 */
    hollow: boolean;
}
function headed(tokens: Token[]): Token[] {
    const [first, second, ...rest] = tokens;
    if (
        first?.type !== "strong" ||
        second?.type !== "text" ||
        !/^\s/.test(second.raw)
    )
        return tokens;
    const { raw, text } = first as Tokens.Strong;
    const lead: LeadToken = {
        type: "lead",
        raw,
        tokens: innerOf(first) ?? [],
        hollow: HOLLOW.test(text),
    };
    return [lead, second, ...rest];
}

/** 段首的左括号收掉左边空着的半个字，和上下几行对齐 */
function flush(tokens: Token[]): Token[] {
    const [first, ...rest] = tokens;
    if (!first) return tokens;
    if (first.type !== "text") {
        const inside =
            /^(?:strong|lead|em)$/.test(first.type) && innerOf(first);
        return inside ? [{ ...first, tokens: flush(inside) }, ...rest] : tokens;
    }
    const whole = (first as Tokens.Text).text;
    return OPENS.test(whole)
        ? [
              { type: "open", raw: whole[0], text: whole[0] },
              text(whole.slice(1)),
              ...rest,
          ]
        : tokens;
}

/** 排版前的最后一步：段首的小标题和括号摆好，段末的词不拆开；角标跟紧前面的词，和后面那句
 *  隔开。角标后面是标点时标点跟着它，什么也没有时不隔 */
export function arrange(tokens: Token[]): Token[] {
    let out: Token[] = [];
    for (const given of tokens) {
        const token = titled(given);
        if (token.type === "list")
            for (const item of (token as Tokens.List).items)
                item.tokens = arrange(item.tokens);
        else if ("tokens" in token && token.tokens) {
            // 列表项里的一行字是带子项的 text
            token.tokens = /^(?:paragraph|text)$/.test(token.type)
                ? closed(flush(arrange(headed(token.tokens))))
                : arrange(token.tokens);
        }
        if (token.type === "cite") {
            const [rest, word] = seat(out);
            out = word.tokens.length
                ? [
                      ...rest,
                      { type: "keep", raw: token.raw, cite: token, ...word },
                  ]
                : [...out, token];
            continue;
        }
        const chip = chipAt(out.at(-1));
        if (!chip) {
            out.push(token);
            continue;
        }
        if (token.type !== "text") {
            out.push({ type: "gap", raw: " " }, token);
            continue;
        }
        const next = (token as Tokens.Text).text.trimStart();
        chip.after = LEADING_STOPS.exec(next)?.[0];
        const rest = next.slice(chip.after?.length ?? 0);
        if (!rest.trim()) continue;
        if (!chip.after && !OPENS.test(rest))
            out.push({ type: "gap", raw: " " });
        out.push(text(rest));
    }
    return out;
}

/** 整段的出处跟在最后一段话的末尾；最后不是一段话时自成一行。number 是它在引文里排第几 */
export function signed(tokens: Token[], number: number): Token[] {
    const mark: CiteToken = { type: "cite", raw: "", marks: [number] };
    const at = tokens.findLastIndex((token) => token.type !== "space");
    const last = tokens[at];
    return last?.type === "paragraph"
        ? tokens.with(at, {
              ...last,
              tokens: [...(innerOf(last) ?? []), mark],
          })
        : [...tokens, { type: "paragraph", raw: "", tokens: [mark] }];
}

/** 中文里列表的横线和序号常常紧挨着字写，标准语法认不出来，替它们隔开 */
const BULLET =
    /^([ \t]*)(?:[-•·]|(\d{1,2})[.、）)])(?=[\p{Script=Han}《「『“（【])/gmu;
export const listed = (source: string): string =>
    source.replace(BULLET, (_, indent: string, number?: string) =>
        number ? `${indent}${number}. ` : `${indent}- `,
    );

export const parse = (source: string): Token[] =>
    tightenAll(markdown.lexer(listed(source)));

/** 只解析行内语法，用于图注、说明与单元格 */
export function parseInline(source: string): Token[] {
    const [first, ...rest] = parse(source.replace(/\s*\n\s*/g, " "));
    if (rest.length || !first || !("tokens" in first) || !first.tokens)
        return [text(source)];
    return first.type === "paragraph" ? first.tokens : [text(source)];
}

/** 含有这些字符才值得解析，其余当普通文字 */
export const hasMarkup = (text: string): boolean => /[$*`[\\~_<&]/.test(text);

const ENTITY: Record<string, string> = {
    "&lt;": "<",
    "&gt;": ">",
    "&amp;": "&",
    "&quot;": '"',
    "&#39;": "'",
    "&nbsp;": " ",
};
export const decode = (text: string): string =>
    text.replace(/&(?:lt|gt|amp|quot|#39|nbsp);/g, (name) => ENTITY[name]);

const LIMITS = { maxSize: 20, maxExpand: 400 };

/** 公式转成 HTML；写错的公式按原文显示 */
export function mathHtml(tex: string, display = false): string {
    return katex.renderToString(tex, {
        ...LIMITS,
        displayMode: display,
        throwOnError: false,
        strict: "ignore",
        errorColor: "inherit",
    });
}

/** 带符号类名的公式；套完类名后排不出来时返回空，由调用方退回原公式 */
export function termsHtml(tex: string): string | undefined {
    try {
        return katex.renderToString(tex, {
            ...LIMITS,
            displayMode: true,
            throwOnError: true,
            strict: "ignore",
            trust: (context) => context.command === "\\htmlClass",
        });
    } catch {
        return undefined;
    }
}
