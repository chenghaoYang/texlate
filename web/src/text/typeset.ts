// 中文排版里 CSS 还管不到的四件事。间隙本身由 text-autospace 给，这里只补它漏掉的地方。

const HAN = /\p{Script=Han}/u;
const UNIT = /[%‰°℃]/;

/** 两段文字相接处是否要留中西间隙 */
export function needsGap(before: string, after: string): boolean {
    return (
        (/\p{Script=Han}$/u.test(before) &&
            /^[\p{Script=Latin}\p{Script=Greek}\p{Nd}]/u.test(after)) ||
        (/[\p{Script=Latin}\p{Script=Greek}\p{Nd}%‰°℃]$/u.test(before) &&
            /^\p{Script=Han}/u.test(after))
    );
}

/** 去掉汉字与字母、数字之间手打的空格。留着空格，浏览器就不再加间隙，宽窄也会不一致。
 *  单位符号后面的空格保留：浏览器不在那里加间隙。 */
export function tidySpaces(text: string): string {
    return text
        .replace(/(\p{Script=Han}) +(?=[\p{Script=Latin}\p{Nd}])/gu, "$1")
        .replace(/([\p{Script=Latin}\p{Nd}]) +(?=\p{Script=Han})/gu, "$1");
}

// ---------------------------------------------------------------- 标题断行

const NO_START = /^[\p{Pe}\p{Pf}，。、；：！？…—·,.;:!?%]/u;
const NO_END = /[\p{Ps}\p{Pi}]$/u;
/** 助词跟着前一个词走，不落到行首 */
const PARTICLE = /^[了着的们吗呢吧啊]$/;
const PAUSE = /[，。；：？！]$/;
/** 一个字就是一个词的，前后都可以断行 */
const WORD =
    /^[一不与且中为之也于从以但使其到及只在型对将就已并很或把按是更最有未来比用由而能至若被要让该跨还这那都问]$/;
/** 管着后一个词的：大语言模型、自回归、预训练 */
const PREFIX = /^[大小多单双超预微自反可非无高低半全新元零弱强长短深]$/;
const SINGLE = /^\p{Script=Han}$/u;
let words: Intl.Segmenter | undefined;

/** 词典不认识的词会被拆成单字，「反思式」成了三段，这些单字要接回去 */
function broken(last: string, segment: string): boolean {
    const lone = (text: string) => SINGLE.test(text) && !WORD.test(text);
    if (lone(last)) return HAN.test(segment) && !WORD.test(segment);
    return (
        lone(segment) &&
        !PREFIX.test(segment) &&
        /\p{Script=Han}$/u.test(last) &&
        !WORD.test(last.slice(-1)) &&
        !PARTICLE.test(last.slice(-1))
    );
}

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
                PARTICLE.test(segment) ||
                NO_END.test(last) ||
                !(HAN.test(last) || HAN.test(segment)) ||
                broken(last, segment));
        if (joined) parts[parts.length - 1] = last + segment;
        else parts.push(segment);
    }
    return parts;
}

/** 再按逗号、句号等把这些小段归成分句 */
export function titleClauses(text: string): string[][] {
    const clauses: string[][] = [];
    let open = false;
    for (const word of titleWords(text)) {
        if (open) clauses.at(-1)!.push(word);
        else clauses.push([word]);
        open = !PAUSE.test(word);
    }
    return clauses;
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
const MARK = new RegExp(
    `[${CLOSE}](?=[${CLOSE}${OPEN}])|[${OPEN}](?=[${OPEN}])|[%‰°℃](?=\\p{Script=Han})`,
    "gu",
);

const EAST = "\\p{Script=Han}，。、；：？！（）【】《》〈〉「」『』";
const WEST = "\\p{Script=Latin}\\p{Script=Greek}\\p{Nd}“”";
const LOOSE = new RegExp(
    `(?<=[${EAST}])[ \u00a0]+(?=[${EAST}${WEST}\\[])|(?<=[${WEST}\\]])[ \u00a0]+(?=[${EAST}])`,
    "gu",
);

/**
 * 去掉中文与中文、中文与西文之间手打的空格，在 `typeset` 之前调用。空格常落在加粗、
 * 公式、引文的边上，单看一小段文字判断不出来，所以把整段连起来看，再各自改回去。
 */
export function tidy(root: HTMLElement): void {
    const leaves: { node: Text; from: number }[] = [];
    let whole = "";
    const read = (node: Node): void => {
        if (node instanceof Text) {
            leaves.push({ node, from: whole.length });
            whole += node.data;
        } else if (node instanceof Element) {
            if (node.matches(ATOM)) whole += "x";
            else if (node.matches("br")) whole += "\n";
            else node.childNodes.forEach(read);
        }
    };
    root.childNodes.forEach(read);
    const cuts = [...whole.matchAll(LOOSE)].reverse();
    if (!cuts.length) return;
    for (const { node, from } of leaves)
        for (const cut of cuts) {
            const start = Math.max(cut.index - from, 0);
            const end = Math.min(cut.index + cut[0].length - from, node.length);
            if (start < end) node.deleteData(start, end - start);
        }
}

/**
 * 补两处细节，可重复调用：
 *   1. 行内元素与公式两侧的中西间隙。WebKit 会漏掉开头那个，又把结尾那个画到元素前面，
 *      所以两侧都由 .gap-s 与 .gap-e 给，它们带的零宽空格同时挡住画错的那个；
 *   2. 相邻全角标点收掉多出的半个字，百分号等单位与后面的汉字隔开。
 */
export function typeset(root: HTMLElement): void {
    let before = ""; // 上一个可见字符；公式按字母看待
    let entered: Element | null = null; // 此后进入的最外层行内元素
    let left: Element | null = null; // 此后走出的最外层行内元素或公式

    const text = (value: string): void => {
        if (!value) return;
        if (needsGap(before, value)) {
            if (entered) entered.classList.add("gap-s");
            else left?.classList.add("gap-e");
        }
        before = value;
        entered = left = null;
    };

    const visit = (node: Node): void => {
        if (node instanceof Text) return text(node.data);
        if (!(node instanceof Element)) return;
        const block = node.matches(BLOCK);
        if (block || node.matches(SKIP)) {
            before = "";
            entered = left = null;
        }
        if (node.matches(SKIP)) return;
        // 上下标是脚注号，紧跟正文，两侧都不留空
        const note = node.matches("sup, sub");
        if (note) node.classList.add("gap-0");
        else if (!block) entered ??= node;
        if (node.matches(ATOM)) text("x");
        else for (const child of [...node.childNodes]) visit(child);
        if (block) before = "";
        else if (entered === node) entered = null;
        else if (!note) left = node;
    };
    for (const child of [...root.childNodes]) visit(child);
    mark(root);
}

function mark(root: HTMLElement): void {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        if (!node.parentElement?.closest(`${SKIP}, code, ${ATOM}, .mark`))
            nodes.push(node);
    }
    for (const node of nodes) {
        for (const hit of [...node.data.matchAll(MARK)].reverse()) {
            const span = document.createElement("span");
            span.className = UNIT.test(hit[0]) ? "mark gap-e" : "mark squeeze";
            const char = node.splitText(hit.index);
            char.splitText(1);
            char.replaceWith(span);
            span.append(char);
        }
    }
}
