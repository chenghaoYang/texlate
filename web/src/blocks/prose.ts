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
}

const innerOf = (token: Token): Token[] | undefined =>
    token.type === "list"
        ? (token as Tokens.List).items
        : "tokens" in token
          ? token.tokens
          : undefined;

/** 正文里的角标，按阅读的先后 */
export const marksIn = (tokens: readonly Token[]): CiteToken[] =>
    tokens.flatMap((token) =>
        token.type === "cite"
            ? [token as CiteToken]
            : marksIn(innerOf(token) ?? []),
    );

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

const markdown = new Marked();
markdown.use({ extensions: [math, cite, strong] });

/** 整段外文要标明语言，字体、行高与断词都按它来 */
export const langOf = (text: string): "en" | undefined =>
    /\p{Script=Han}/u.test(text) ? undefined : "en";

const EAST = "\\p{Script=Han}，。、；：？！（）【】《》〈〉「」『』";
const WEST = "\\p{Script=Latin}\\p{Script=Greek}\\p{Nd}“”";
/** 中文与中文、中文与西文之间手打的空格；该有的间隙由排版给 */
const LOOSE = new RegExp(
    `(?<=[${EAST}]) +(?=[${EAST}${WEST}])|(?<=[${WEST}]) +(?=[${EAST}])`,
    "gu",
);
export const tighten = (text: string): string => text.replace(LOOSE, "");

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
                whole += "x";
            } else if (token.type !== "cite") whole += "\n";
        }
    };
    walk(tokens);
    const cuts = [...whole.matchAll(LOOSE)].map(
        (hit) => [hit.index, hit.index + hit[0].length] as const,
    );
    if (cuts.length)
        for (const { token, from } of leaves)
            token.text = [...token.text.matchAll(/ +|[^ ]+/g)]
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
const BLOCKS = /^(?:paragraph|heading|list_item|blockquote)$/;

export const parse = (text: string): Token[] =>
    tightenAll(markdown.lexer(text));

/** 只解析行内语法，用于图注、说明与单元格 */
export function parseInline(text: string): Token[] {
    const [first, ...rest] = parse(text.replace(/\s*\n\s*/g, " "));
    if (rest.length || !first || !("tokens" in first) || !first.tokens)
        return [{ type: "text", raw: text, text }];
    return first.type === "paragraph"
        ? first.tokens
        : [{ type: "text", raw: text, text }];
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
