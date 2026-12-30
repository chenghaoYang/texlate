// 公式：把源码里的环境换成 KaTeX 认得的写法，编号放在行末。
// KaTeX 没有收录的命令先补上；仍排不出来的照原样显示源码，不留空白。

import katex from "katex";
import "katex/dist/katex.min.css";

import type { DocInline } from "../../api/client";
import { el } from "./dom";

export type Formula = Extract<DocInline, { type: "display" }>;

// ---------------------------------------------------------------- 补上的命令

/** KaTeX 展开宏时给的上下文，只写出用得到的部分 */
interface Expander {
    mode: "math" | "text";
    future(): { text: string };
    popToken(): { text: string };
    consumeArgs(count: number): unknown;
}
type Macro = string | ((at: Expander) => string);

/** 丢掉命令和它后面的几个参数：字号、行距一类只管排版的命令 */
const drop =
    (count: number): Macro =>
    (at) => {
        at.consumeArgs(count);
        return "";
    };

/** 在格子里换行的几条命令；文字里不能直接写矩阵，要先回到公式 */
const stack: Macro = (at) => {
    if (at.future().text === "[")
        while (!["]", "EOF"].includes(at.popToken().text));
    return at.mode === "text"
        ? "$\\begin{array}{c}\\text{#1}\\end{array}$"
        : "\\begin{array}{c}#1\\end{array}";
};

const MACROS: Record<string, Macro> = {
    "\\nicefrac": "{^{#1}\\!/_{#2}}",
    "\\sfrac": "{^{#1}\\!/_{#2}}",
    "\\mathds": "\\mathbb{#1}",
    "\\mathbbm": "\\mathbb{#1}",
    "\\mathpzc": "\\mathcal{#1}",
    "\\textsc": "\\text{#1}",
    "\\textsl": "\\textit{#1}",
    "\\ensuremath": "#1",
    "\\makecell": stack,
    "\\shortstack": stack,
    "\\thead": stack,
    "\\xspace": "",
    "\\selectfont": "",
    "\\allowdisplaybreaks": "",
    "\\displaybreak": "",
    "\\footnotemark": "",
    "\\fontseries": drop(1),
    "\\fontshape": drop(1),
    "\\fontfamily": drop(1),
    "\\fontsize": drop(2),
    "\\vspace": drop(1),
    "\\cellcolor": drop(1),
    "\\rowcolor": drop(1),
};

/** 碰到过的陌生命令。后面跟着花括号的多半是换字体，只显示括号里的内容；
 *  单独出现的是某个符号，写出命令名，好知道这里少了东西 */
const strangers: Record<string, Macro> = {};
const stranger =
    (name: string): Macro =>
    (at) => {
        if (at.future().text === "{") return "";
        const shown = `\\textbackslash ${name.slice(1)}`;
        return at.mode === "text" ? shown : `\\text{${shown}}`;
    };

const UNDEFINED = /Undefined control sequence: (\\[A-Za-z@]+)/;

function render(tex: string, displayMode: boolean): HTMLElement {
    const host = el("span");
    for (;;) {
        try {
            katex.render(tex, host, {
                displayMode,
                macros: { ...MACROS, ...strangers },
                strict: "ignore",
                throwOnError: true,
                maxSize: 40,
                maxExpand: 5000,
            });
            return host.firstElementChild as HTMLElement;
        } catch (error) {
            const name = UNDEFINED.exec(String(error))?.[1];
            if (!name || name in strangers || name in MACROS)
                return el("code", "read-raw", tex);
            strangers[name] = stranger(name);
        }
    }
}

// ---------------------------------------------------------------- 行内公式

const drawn = new Map<string, HTMLElement>();

/** 行内公式。同一个符号在一篇里出现几十次，排好一份之后只复制 */
export function inlineMath(tex: string): HTMLElement {
    let first = drawn.get(tex);
    if (!first) {
        first = render(tex, false);
        drawn.set(tex, first);
    }
    return first.cloneNode(true) as HTMLElement;
}

// ---------------------------------------------------------------- 独占一行的公式

const ALIGNED = /^(?:align|alignat|xalignat|flalign|eqnarray)$/;
const STACKED = /^(?:gather|multline)$/;
const INTERTEXT = /\\(?:short)?intertext\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g;
const TOKEN = /\\(begin|end)\b|\\.|[{}&]/gs;
/** 不带星号时 KaTeX 会自己从 1 编起，和论文里的编号对不上 */
const SELF_NUMBERED = /\\(begin|end)\s*\{(align|alignat|gather|equation)\}/g;

/** `a &=& b` 有三列，`align` 里只要一个对齐点，去掉第二个 */
function twoColumns(tex: string): string {
    let depth = 0;
    let seen = 0;
    return tex.replace(TOKEN, (piece, env?: string) => {
        if (env === "begin" || piece === "{") depth++;
        else if (env === "end" || piece === "}") depth--;
        else if (piece === "&" && !depth && ++seen === 2) return "";
        return piece;
    });
}

/** 整个公式块的写法。一律用不自动编号的环境，论文里的编号写在行末 */
export function displayTex({ env, rows }: Formula): string {
    const lines = rows.map(({ tex, number }) => {
        let line = tex
            .replace(INTERTEXT, "&\\text{$1}\\\\")
            .replace(SELF_NUMBERED, "\\$1{$2*}");
        if (env === "alignat" || env === "xalignat")
            line = line.replace(/^\s*\{\d+\}/, "");
        if (env === "eqnarray") line = twoColumns(line);
        return number ? `${line} \\tag*{(${number})}` : line;
    });
    const name = ALIGNED.test(env) ? "align*" : STACKED.test(env) && "gather*";
    return name
        ? `\\begin{${name}}${lines.join("\\\\")}\\end{${name}}`
        : lines.join("\\\\");
}

/** KaTeX 把编号叠在行末，公式一长就压在一起。这里把公式本体包起来，由样式给两者各分一栏 */
function splitNumber(shown: HTMLElement): void {
    const line = shown.querySelector(".katex-html");
    const number = line?.querySelector(":scope > .katex-tag");
    if (!line || !number) return;
    const body = el("span", "read-formula");
    body.append(...[...line.childNodes].filter((node) => node !== number));
    line.prepend(body);
}

/** 独占一行的公式。标签写在外层，交叉引用据此找到它 */
export function displayMath(formula: Formula): HTMLElement {
    const shown = render(displayTex(formula), true);
    if (shown.matches(".read-raw"))
        shown.textContent = formula.rows.map((row) => row.tex).join("\n");
    else splitNumber(shown);
    const box = el("div", "read-math", shown);
    const labels = formula.rows.flatMap((row) => row.labels ?? []);
    if (labels.length) box.dataset.labels = labels.join(" ");
    return box;
}
