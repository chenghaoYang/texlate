// 中文排版里 CSS 还管不到的几件事。间隙本身由 text-autospace 给，这里只补它漏掉的地方。

const HAN = /\p{Script=Han}/u;
const UNIT = /[%‰°℃]/;

/** 整段外文要标明语言，字体和断词都按它来 */
export const langOf = (text: string): "en" | undefined =>
    HAN.test(text) ? undefined : "en";

/** 两段文字相接处是否要留中西间隙 */
export function needsGap(before: string, after: string): boolean {
    return (
        (/\p{Script=Han}$/u.test(before) &&
            /^[\p{Script=Latin}\p{Script=Greek}\p{Nd}]/u.test(after)) ||
        (/[\p{Script=Latin}\p{Script=Greek}\p{Nd}%‰°℃]$/u.test(before) &&
            /^\p{Script=Han}/u.test(after))
    );
}

/** 数和后面的单位写在同一行，如 14.5 ms、16 MiB */
const MEASURE =
    /(?<=\d) (?=(?:[\p{Script=Latin}µμ]{1,3}(?![\p{Script=Latin}\d])|[%‰°℃]))/gu;
export const keepUnits = (text: string): string =>
    text.replace(MEASURE, "\u00a0");

/** 去掉汉字与字母、数字之间手打的空格。留着空格，浏览器就不再加间隙，宽窄也会不一致。
 *  单位符号后面的空格保留：浏览器不在那里加间隙。《Gemma 4》这样的短书名、不长的名字和它
 *  后面的版本号，不在空格处断开。 */
export function tidySpaces(text: string): string {
    return keepUnits(text)
        .replace(/(\p{Script=Han}) +(?=[\p{Script=Latin}\p{Nd}])/gu, "$1")
        .replace(/([\p{Script=Latin}\p{Nd}]) +(?=\p{Script=Han})/gu, "$1")
        .replace(/《[^》]{1,20}》/g, (name) => name.replaceAll(" ", "\u00a0"))
        .replace(/\b([A-Z]\w{0,8}) (?=\d+(?:\.\d+)*(?![\w%.]))/g, "$1\u00a0");
}

/** 反过来补上空格。系统菜单、通知和窗口标题没有样式可用，间隙只能写在字里 */
export function spaced(text: string): string {
    return text
        .replace(/(\p{Script=Han})(?=[\p{Script=Latin}\p{Nd}])/gu, "$1 ")
        .replace(/([\p{Script=Latin}\p{Nd}%‰°℃])(?=\p{Script=Han})/gu, "$1 ");
}

// ---------------------------------------------------------------- 标题断行

const NO_START = /^[\p{Pe}\p{Pf}，。、；：！？…—·,.;:!?%]/u;
const NO_END = /[\p{Ps}\p{Pi}]$/u;
/** 全角的停顿后面、左括号前面总可以换行，两边都是外文也一样 */
const STOPPED = /[，。、；：？！]$/;
const OPENER = /^[（【《〈「『〔〖]/;
const PAUSE = /[，。；：？！]$/;
let words: Intl.Segmenter | undefined;

// 浏览器的分词器不认得论文里的术语，会切成“优|化”“测试|时|算|力”“大|语言|模型”。
// 边界切错的几个词直接列出，其余零散的单字按下面几条接回去。
// 引号里的短语和不长的书名也不拆：“试过什么”《自训练与自博弈》。
const TERMS =
    /(“[^“”]{1,6}”|《[^《》]{1,12}》|大语言模型|群?组相对|端到端|[预后]训练|对齐|对数(?!据)|(?<!生)成对|配对|[前纵横]向|键值|缓存|量化|比特|基线|芯片|内核|词元|路由|调用|候选|离散|旨在|尤为|至关重要|先(?=生成)|伯克利)/;
/** 总是跟着前一个词：助词，还有“它”“等”和“于”“到”“至” */
const PARTICLE = /^[了着的地得们吗呢吧啊儿它等于到至]$/;
/** 词尾与方位，也接在前一个词上；后面还有一个落单的字时，两个字才是一个词：时延、后验 */
const SUFFIX =
    /^[化性率度量级力器机型式者体人头集库箱群类版区域界端族图词项条次帧谱学线链流树核熵律点题值法解时中上下内里间后出]$/;
/** 打头的字接在后一个词上 */
const HEAD =
    /(?:^|\P{Script=Han})[一二三四五六七八九十几两大小多少高低长短快慢粗细强弱新旧原源单双主副全半每各第哪这那该本其同另更最较很仅均未不无非反免自可再既并且但有先还则应别即当随所来去带逐近预超跨子元流潜冷热零伪微假纯难易待经]$/u;
/** 自成一词的单字，不和旁边的单字并在一起 */
const ALONE =
    /^[与和及或在从让把将被由对向按比是以而为用给也都就才又仍却只已能会要]$/;
const SINGLE = /^\p{Script=Han}$/u;
/** 3-5、1/100、2.15× 这样的数，前面带着汉字时也不拆开 */
const NUMERIC = [/[\d/–×±-]$/, /^[\d/–×±°-]/] as const;
/** 表 7、图 3 */
const LABEL = [/[表图式]$/, /^\s?\d/] as const;
/** 词典把“了一场”切成“了一|场” */
const JOINT = /^([了有出成过])(一)$/;

const stray = (piece = ""): boolean =>
    SINGLE.test(piece) &&
    ![PARTICLE, SUFFIX, HEAD, ALONE].some((kind) => kind.test(piece));

/** 把标题切成不该从中间断开的小段；标点跟着前一个词，左括号跟着后一个词 */
export function titleWords(text: string): string[] {
    if (!HAN.test(text)) return [text];
    const cutter = (words ??= new Intl.Segmenter("zh", {
        granularity: "word",
    }));
    const pieces = text
        .split(TERMS)
        .flatMap((piece, i) =>
            i % 2
                ? [piece]
                : Array.from(cutter.segment(piece), ({ segment }) => segment),
        )
        .flatMap((piece) => JOINT.exec(piece)?.slice(1) ?? [piece]);
    const parts: string[] = [];
    /** 最后一段到目前为止全是零散的单字 */
    let loose = false;
    for (const [i, piece] of pieces.entries()) {
        const last = parts.at(-1);
        const [next, after] = [pieces[i + 1], pieces[i + 2]];
        const pair = stray(next) && !stray(after) && !SUFFIX.test(after);
        const tail = PARTICLE.test(piece) || (SUFFIX.test(piece) && !pair);
        const single = SINGLE.test(piece) && !tail && !ALONE.test(piece);
        const joined: boolean =
            last !== undefined &&
            (NO_START.test(piece) ||
                NO_END.test(last) ||
                !(
                    HAN.test(last) ||
                    HAN.test(piece) ||
                    STOPPED.test(last) ||
                    OPENER.test(piece)
                ) ||
                (NUMERIC[0].test(last) && NUMERIC[1].test(piece)) ||
                (LABEL[0].test(last) && LABEL[1].test(piece)) ||
                (HEAD.test(last) && /^[\p{L}\p{N}]/u.test(piece)) ||
                (tail && !/\s$/.test(last) && !STOPPED.test(last)) ||
                (single && (loose || /\d$/.test(last))));
        if (joined) parts[parts.length - 1] = last + piece;
        else parts.push(piece);
        loose = single && (loose || !joined);
    }
    return parts;
}

/** 末行至少有这么宽，再短就显得孤零零。一个汉字算一，外文字母算半个 */
const LAST_LINE = 4;
/** 为此连在一起的也不超过这么宽 */
const LAST_PIECE = 7;
const breadth = (text = ""): number =>
    [...text].reduce(
        (sum, char) => sum + (/[\u2e80-\uffef]/.test(char) ? 1 : 0.5),
        0,
    );

/** 末尾几个词该留在一行，说明文字的最后一行就不会只剩一两个字。很短的字不能连到只在开头剩下
 *  一两个字，那样轮到第一行孤零零 */
export function lastFew(words: string[]): number {
    const whole = breadth(words.join(""));
    let count = 1;
    let width = breadth(words.at(-1));
    while (count < words.length && width < LAST_LINE) {
        width += breadth(words[words.length - count - 1]);
        if (width > LAST_PIECE || whole - width < LAST_LINE) break;
        count++;
    }
    return count;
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
const NOTE = "sup, sub";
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
 * 去掉中文与中文、中文与西文之间手打的空格，数和单位之间的换成不换行的，在 `typeset` 之前
 * 调用。空格常落在加粗、公式、引文的边上，单看一小段文字判断不出来，所以把整段连起来看，再
 * 各自改回去。
 */
export function tidy(root: HTMLElement): void {
    const leaves: { node: Text; from: number }[] = [];
    let whole = "";
    const read = (node: Node): void => {
        if (node instanceof Text) {
            leaves.push({ node, from: whole.length });
            whole += node.data;
        } else if (node instanceof Element) {
            if (node.matches(ATOM))
                whole += /\d$/.test(node.textContent) ? "0" : "x";
            else if (node.matches("br")) whole += "\n";
            else node.childNodes.forEach(read);
        }
    };
    root.childNodes.forEach(read);
    whole = keepUnits(whole);
    const cuts = [...whole.matchAll(LOOSE)].reverse();
    for (const { node, from } of leaves) {
        const kept = whole.slice(from, from + node.length);
        if (kept !== node.data && !node.parentElement?.closest("code"))
            node.data = kept;
        for (const cut of cuts) {
            const start = Math.max(cut.index - from, 0);
            const end = Math.min(cut.index + cut[0].length - from, node.length);
            if (start < end) node.deleteData(start, end - start);
        }
    }
}

/**
 * 补三处细节，可重复调用：
 *   1. 行内元素与公式两侧的中西间隙。WebKit 会漏掉开头那个，又把结尾那个画到元素前面，
 *      所以两侧都由 .gap-s 与 .gap-e 给，它们带的零宽空格同时挡住画错的那个；
 *   2. 相邻全角标点收掉多出的半个字，百分号等单位与后面的汉字隔开；
 *   3. 公式和紧挨着它的括号、逗号写在同一行，短的公式不从中间拆开。
 */
export function typeset(root: HTMLElement): void {
    let before = ""; // 上一个可见字符；公式按字母看待
    let entered: Element | null = null; // 此后进入的最外层行内元素
    let left: Element | null = null; // 此后走出的最外层行内元素或公式

    const text = (value: string): void => {
        if (!value) return;
        // 标题里的词末尾已经带着间隙，不再多给一份
        if (needsGap(before, value) && !left?.classList.contains("gap-e")) {
            if (entered) entered.classList.add("gap-s");
            else left?.classList.add("gap-e");
        }
        before = value;
        entered = left = null;
    };

    const visit = (node: Node): void => {
        if (node instanceof Text) return text(node.data);
        if (!(node instanceof Element)) return;
        // 只管不换行，间隙照里面的算
        if (node.matches(".glue")) return [...node.childNodes].forEach(visit);
        const block = node.matches(BLOCK);
        // 上下标是脚注号，紧跟正文，两侧和里面都不留空
        const note = node.matches(NOTE);
        const whole = note || node.matches(SKIP);
        if (block || whole) {
            before = "";
            entered = left = null;
        }
        if (note) node.classList.add("gap-0");
        if (whole) return;
        if (!block) entered ??= node;
        if (node.matches(ATOM)) text("x");
        else for (const child of [...node.childNodes]) visit(child);
        if (block) before = "";
        else if (entered === node) entered = null;
        else left = node;
    };
    for (const child of [...root.childNodes]) visit(child);
    wrap(root, MARK, (hit) => (UNIT.test(hit) ? "mark gap-e" : "mark squeeze"));
    glue(root);
}

/** 把文字里认出来的每一段各包一层 */
export function wrap(
    root: HTMLElement,
    pattern: RegExp,
    className: (hit: string) => string,
): void {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        if (!node.parentElement?.closest(`${SKIP}, code, ${ATOM}, .mark`))
            nodes.push(node);
    }
    for (const node of nodes) {
        for (const hit of [...node.data.matchAll(pattern)].reverse()) {
            const span = document.createElement("span");
            span.className = className(hit[0]);
            const piece = node.splitText(hit.index);
            const rest = piece.splitText(hit[0].length);
            piece.replaceWith(span);
            span.append(piece);
            if (!rest.length) rest.remove();
        }
        if (!node.length) node.remove();
    }
}

// 公式是一串方块，浏览器在它两边和每一块之间都能换行，括号就和公式拆到了两行。这里把它当成
// 一个字母：旁边是空格、汉字，或是前面收尾、后面另起头的标点，才可以断开。
const TIED_BEFORE = new RegExp(
    "(?:[\\p{Script=Latin}\\p{Nd}]+(?:[.,]\\p{Nd}+)*" +
        `|[^\\s\\p{Script=Han}${CLOSE}？！”’…—])\u00a0?$`,
    "u",
);
const STOP = `[${CLOSE}？！”’…%‰°℃.,;:!?)\\]}]`;
const STOPS = new RegExp(`^${STOP}+`, "u");
/** 一直到下一个可以换行的地方：全角标点和破折号后面能断；词中间的连字符后面，不是数字也能断 */
const TIED_AFTER = new RegExp(
    `^(?:${STOP}|\u00a0|(?<=[-–—])[-–—\\d]|` +
        `(?<![${CLOSE}？！”…–—]|.-)[^\\s\\p{Script=Han}${OPEN}“‘])+`,
    "u",
);

/** 不超过这么宽的公式不从中间拆开 */
const SHORT = 8;

/** 旁边该和公式写在一行的那一小段，夹在文字里的先拆出来 */
function tied(node: Node | null, pattern: RegExp): Node | null {
    const before = pattern === TIED_BEFORE;
    if (!before && node instanceof Element && node.matches(NOTE)) return node;
    const found = pattern.exec(node?.textContent ?? "")?.[0].length;
    if (!found) return null;
    if (node instanceof Text) {
        if (found === node.length) return node;
        if (before) return node.splitText(node.length - found);
        node.splitText(found);
        return node;
    }
    if (!(node instanceof Element)) return null;
    // 紧挨着的前一个公式，还有收过空的标点、一小段代码，整个带上
    return (before && node.matches(`${ATOM}, .glue`)) ||
        (!node.childElementCount && node.textContent.length <= 8)
        ? node
        : null;
}

function join(unit: Element): Element {
    const before = tied(unit.previousSibling, TIED_BEFORE);
    let after = tied(unit.nextSibling, TIED_AFTER);
    if (!before && !after) return unit;
    const line = document.createElement("span");
    line.className = "glue";
    unit.replaceWith(line);
    if (before) line.append(before);
    line.append(unit);
    // 后面跟着的标点一个也不能落下：有一个留在外面，它会把前面几个一起带到下一行
    for (; after; after = tied(line.nextSibling, STOPS)) line.append(after);
    // 拆开的正好是汉字和字母、数字相接的地方，浏览器不再给间隙
    const data = (node: Node | null) => (node instanceof Text ? node.data : "");
    if (needsGap(data(line.previousSibling), data(line.firstChild)))
        line.classList.add("gap-s");
    if (needsGap(data(line.lastChild), data(line.nextSibling)))
        line.classList.add("gap-e");
    return line;
}

function glue(root: Element): void {
    for (const formula of root.querySelectorAll(ATOM)) {
        if (formula.closest(".katex-display, .glue")) continue;
        let unit = join(formula);
        // 只包着这个公式的加粗、链接，标点写在它外面
        for (;;) {
            const box = unit.parentElement!;
            if (box === root || box.childNodes.length > 1 || box.matches(BLOCK))
                break;
            unit = join(box);
        }
    }
    for (const line of root.querySelectorAll(".katex-html")) {
        const [, ...rest] = line.querySelectorAll(":scope > .katex-base");
        if (!rest.length || line.closest(".katex-display")) continue;
        const letters = line.textContent.replaceAll("\u200b", "");
        // 关系符号两边各有半个字的空。格子里的照旧能断，表格才收得窄
        if (
            breadth(letters) + rest.length <= SHORT &&
            !line.closest("td, th")
        ) {
            line.classList.add("glue");
        } else if (line.closest(".glue")) {
            // 长的从第二块起照旧可以换行，不然排不下
            const free = document.createElement("span");
            free.className = "glue-free";
            rest[0].replaceWith(free);
            free.append(...rest);
        }
    }
}
