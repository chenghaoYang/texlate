// 中文排版里 CSS 还管不到的四件事。间隙本身由 text-autospace 给，这里只补它漏掉的地方。

const HAN = /\p{Script=Han}/u;
const LATIN = /[\p{Script=Latin}\p{Script=Greek}\p{Nd}]/u;

/** 去掉汉字与字母、数字之间手打的空格。留着空格，浏览器就不再加间隙，宽窄也会不一致。 */
export function tidySpaces(text: string): string {
    return text
        .replace(/(\p{Script=Han}) +(?=[\p{Script=Latin}\p{Nd}])/gu, "$1")
        .replace(/([\p{Script=Latin}\p{Nd}%]) +(?=\p{Script=Han})/gu, "$1");
}

// ---------------------------------------------------------------- 标题断行

const NO_START = /^[\p{Pe}\p{Pf}，。、；：！？…—·,.;:!?%]/u;
const NO_END = /[\p{Ps}\p{Pi}]$/u;
let words: Intl.Segmenter | undefined;

/** 把标题切成不该从中间断开的小段；标点跟着前一个词，左括号跟着后一个词。 */
export function titleWords(text: string): string[] {
    if (!HAN.test(text)) return [text];
    words ??= new Intl.Segmenter("zh", { granularity: "word" });
    const parts: string[] = [];
    for (const { segment } of words.segment(text)) {
        const last = parts.at(-1);
        const joined =
            last !== undefined &&
            (NO_START.test(segment) ||
                NO_END.test(last) ||
                !(HAN.test(last) || HAN.test(segment)));
        if (joined) parts[parts.length - 1] = last + segment;
        else parts.push(segment);
    }
    return parts;
}

// ---------------------------------------------------------------- 渲染后的补充

const SKIP = "pre, kbd, svg, .textLayer";
const ATOM = ".katex";
const BLOCK =
    "p, div, li, ul, ol, dl, dt, dd, h1, h2, h3, h4, h5, h6, table, tr, td, th, " +
    "blockquote, figure, figcaption, section, article, br, hr, .katex-display";
// 右半边留白的标点，后面再跟标点时多出半个字的空
const CLOSE = "，。、；：）】》〉」』〕〗";
const OPEN = "（【《〈「『〔〖";
const SQUEEZE = new RegExp(
    `[${CLOSE}](?=[${CLOSE}${OPEN}])|[${OPEN}](?=[${OPEN}])`,
    "g",
);

/**
 * 补两处细节，可重复调用：
 *   1. WebKit 不在行内元素的开头处加中西间隙，公式两侧也不加，用 .gap-s 与 .gap-e 补上；
 *   2. 相邻的全角标点收掉多出的半个字，用 .squeeze。
 */
export function typeset(root: HTMLElement): void {
    let before = ""; // 上一个可见字符；公式按字母看待
    let atom: Element | null = null; // 刚结束的公式
    let entered: Element | null = null; // 上一个字符之后进入的最外层行内元素

    const meets = (next: string) =>
        (HAN.test(before) && LATIN.test(next)) ||
        (LATIN.test(before) && HAN.test(next));

    const visit = (node: Node): void => {
        if (node instanceof Text) {
            const text = node.data;
            const first = text.match(/^./su)?.[0];
            if (!first) return;
            if (meets(first))
                (entered ?? atom)?.classList.add(entered ? "gap-s" : "gap-e");
            before = text.match(/.$/su)?.[0] ?? "";
            atom = entered = null;
            return;
        }
        if (!(node instanceof Element)) return;
        if (node.matches(SKIP) || node.matches(BLOCK)) before = "";
        if (node.matches(SKIP)) return;
        if (node.matches(ATOM)) {
            if (HAN.test(before)) node.classList.add("gap-s");
            before = "x";
            atom = node;
            entered = null;
            return;
        }
        const inline = !node.matches(BLOCK);
        // 上标是脚注号，紧跟正文
        if (inline && !node.matches("sup, sub")) entered ??= node;
        for (const child of [...node.childNodes]) visit(child);
        if (entered === node) entered = null;
        if (!inline) before = "";
    };
    for (const child of [...root.childNodes]) visit(child);
    squeeze(root);
}

function squeeze(root: HTMLElement): void {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        if (!node.parentElement?.closest(`${SKIP}, code, ${ATOM}, .squeeze`))
            nodes.push(node);
    }
    for (const node of nodes) {
        const hits = [...node.data.matchAll(SQUEEZE)].map((hit) => hit.index);
        for (const at of hits.reverse()) {
            const mark = document.createElement("span");
            mark.className = "squeeze";
            const char = node.splitText(at);
            char.splitText(1);
            char.replaceWith(mark);
            mark.append(char);
        }
    }
}
