// 从 TeX 源码里认出论文：哪个是主文件，题目和摘要是什么。

export interface Source {
    name: string;
    text: string;
}

/** 去掉注释；\% 是百分号本身 */
const uncomment = (source: string): string =>
    source.replace(/(^|[^\\])%.*$/gm, "$1");

/** from 是左花括号后面的位置，返回配对的右花括号之前的内容 */
function braced(source: string, from: number): string {
    let depth = 1;
    let at = from;
    for (; at < source.length; at++) {
        const c = source[at];
        if (c === "\\") at++;
        else if (c === "{") depth++;
        else if (c === "}" && --depth === 0) break;
    }
    return source.slice(from, at);
}

function argumentOf(source: string, command: RegExp): string {
    const found = command.exec(source);
    return found ? braced(source, found.index + found[0].length) : "";
}

/** 论文自己定义的不带参数的缩写，如 \ours */
const meaning = (source: string, name: string): string =>
    argumentOf(
        source,
        new RegExp(
            String.raw`\\(?:(?:re)?newcommand\*?\s*\{?|def\s*)\\${name}\}?\s*\{`,
        ),
    );

const ARGUMENTS = String.raw`\b\*?\s*(?:\[[^\]]*\]\s*)*(?:\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\})?`;
/** 脚注、引用与编号：连同参数和前面的空格一起去掉 */
const NOTES = new RegExp(
    String.raw`[\s~]*\\(?:thanks|footnote(?:mark|text)?|label|(?:eq|page|[cC])?ref|[a-zA-Z]*cite[a-zA-Z]*)${ARGUMENTS}`,
    "g",
);
/** 间距、环境与别的文件里的内容：换成一个空格 */
const LAYOUT = new RegExp(
    String.raw`\\(?:[vh]space|input|include|begin|end)${ARGUMENTS}`,
    "g",
);

/** 写在字母前面的重音，如 \"o */
const ACCENTS: Record<string, string> = {
    '"': "\u0308",
    "'": "\u0301",
    "`": "\u0300",
    "^": "\u0302",
    "~": "\u0303",
};

/** 去掉一段文字里的排版命令，命令的参数是要印出来的字，留着 */
const unmarked = (tex: string): string =>
    tex
        .replace(NOTES, "")
        .replace(LAYOUT, " ")
        .replace(
            /\\(["'`^~])\s*\{?([a-zA-Z])\}?/g,
            (_, mark: string, letter: string) =>
                (letter + ACCENTS[mark]).normalize("NFC"),
        )
        .replace(/\\\\(?:\[[^\]]*\])?|~|\\[ ,;:!]/g, " ")
        .replace(/\\((?:La)?TeX)\b\s*(?:\{\})?/g, "$1")
        .replace(/\\[a-zA-Z]+\*?(?:\[[^\]]*\])?\s*/g, "")
        .replace(/\\([&%#_$])/g, "$1")
        .replace(/[{}]/g, "")
        .replace(/---?/g, "–")
        .replace(/``|''/g, "“");

/** 去掉排版命令，留下能读的文字；公式写作 $…$，原样保留 */
export function plainTex(tex: string, source = ""): string {
    let text = tex;
    // 缩写里可能还有缩写，展开两层够用
    for (let round = 0; round < 2; round++)
        text = text.replace(
            /\\([a-zA-Z]+)\b(\{\})?/g,
            (whole, name: string) => meaning(source, name) || whole,
        );
    return text
        .replace(
            /\\[([]([\s\S]*?)\\[)\]]/g,
            (_, formula: string) => `$${formula}$`,
        )
        .split(/((?<!\\)\$[^$]+\$)/)
        .map((part, index) => (index % 2 ? part : unmarked(part)))
        .join("")
        .replace(/\s+/g, " ")
        .trim();
}

const TITLE = /\\(?:icml)?title\*?\s*(?:\[[^\]]*\])?\s*\{/i;
const ABSTRACT = /\\begin\s*\{abstract\}([\s\S]*?)\\end\s*\{abstract\}/;
/** 首页上放得下的摘要，再长也看不到 */
const VISIBLE = 2000;

export function readTex(source: string): { title: string; abstract: string } {
    const text = uncomment(source);
    const abstract =
        ABSTRACT.exec(text)?.[1] ?? argumentOf(text, /\\abstract\s*\{/);
    return {
        title: plainTex(argumentOf(text, TITLE), text),
        abstract: plainTex(abstract, text).slice(0, VISIBLE),
    };
}

/** 能单独排版的文件里，名字像主文件的优先，其次取最长的 */
export function mainOf(files: readonly Source[]): Source | undefined {
    const usable = files.filter(
        ({ text }) =>
            /\\document(?:class|style)/.test(uncomment(text)) &&
            /\\begin\s*\{document\}/.test(text),
    );
    const named = (name: string) =>
        /(?:^|\/)(?:main|ms|paper|article|root)\.tex$/i.test(name);
    return usable.sort(
        (a, b) =>
            Number(named(b.name)) - Number(named(a.name)) ||
            b.text.length - a.text.length,
    )[0];
}
