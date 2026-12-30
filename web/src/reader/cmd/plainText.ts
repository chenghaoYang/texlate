// 把页面上的一段写成可以粘贴的纯文字：段落之间空一行，公式写成 TeX，表格用制表符分格。
//
// 不能直接取 textContent：公式里藏着一份 MathML，会写三遍；段落是靠样式分开的，会连成一行；
// 中西文之间的空隙也是样式画的，会挤在一起。这里照着看到的样子重新写。

import { needsGap } from "../../text/typeset";
import { mathIsInline, mathTexSync } from "../cite/copyLatex";
import type { PaneSide } from "./hitContext";

const MATH = ".katex, math, mjx-container";
/** 不是正文：按钮、图、脚注号、标记 */
const SKIP =
    "script, style, template, button, svg, img, video, canvas, input, textarea, select, " +
    ".read-lost, .read-count, sup.read-note, .chunk-badge, .ph-tok";
/** 前后各空一行 */
const APART =
    "p, h1, h2, h3, h4, h5, h6, ul, ol, dl, pre, table, blockquote, figure, figcaption, " +
    "section, article, header, details, summary, .read-p, .ltx_para";
/** 自成一行 */
const LINE =
    "div, li, dt, dd, tr, address, .katex-display, math[display=block]";
/** 小标题和编号，后面留一个空格 */
const LABEL = ".read-lead, .read-by, .read-no, .read-cap-no, .ltx_tag, dt";
/** 双语的地方，两种语言各是一个这样的元素 */
const HALF = ".read-pair > [lang], .read-one > [lang], .read-by";

/** 软连字符和零宽字符只管排版 */
const INVISIBLE = /[\u00ad\u200b\u2060\ufeff]/g;
/** 空白和全角标点，后面不用再加空格 */
const FULL = /[\s，。、；：！？（）【】《》「」『』]$/;
const HAN_WEST =
    /\p{Script=Han}(?=[\p{Script=Latin}\p{Script=Greek}\p{Nd}])|[\p{Script=Latin}\p{Script=Greek}\p{Nd}%‰°℃](?=\p{Script=Han})/gu;

/** 边走边写。空行、空格、记号都先欠着，后面真有字才写，结尾就不会多出来 */
class Writer {
    out = "";
    /** 在表格的一格里，不能换行 */
    cell = false;
    private lines = 0;
    private mark = "";
    private tabs = 0;
    private space = false;
    /** 上一个看得见的字；公式按字母算 */
    private last = "";

    /** 换一行，或者空一行 */
    apart(lines: 1 | 2): void {
        if (this.cell) {
            this.space = true;
            return;
        }
        this.lines = Math.max(this.lines, lines);
        this.tabs = 0; // 一行末尾的空格子不用占位
    }

    gap(): void {
        this.space = true;
    }

    head(mark: string): void {
        this.mark += mark;
    }

    tab(count: number): void {
        this.tabs += count;
    }

    write(text: string, first = text, last = text): void {
        if (!text) return;
        if (this.lines && this.out)
            this.out = this.out.trimEnd() + "\n".repeat(this.lines);
        const lead = this.mark + "\t".repeat(this.tabs);
        const joined =
            this.out && !lead && !FULL.test(this.out) && !/^\s/.test(text);
        if (joined && (this.space || needsGap(this.last, first)))
            this.out += " ";
        this.out += lead + text;
        this.last = last.slice(-2);
        this.lines = this.tabs = 0;
        this.mark = "";
        this.space = false;
    }

    /** 一段文字：连着的空白当一个，行首的不要 */
    words(raw: string): void {
        const text = raw
            .replace(INVISIBLE, "")
            .replace(/\s+/g, " ")
            .replace(HAN_WEST, "$& ");
        const inline = this.out && !this.lines && !this.mark && !this.tabs;
        this.write(inline && !/\s$/.test(this.out) ? text : text.trimStart());
    }
}

/** 表格里每一格在第几列；上面几行向下合并过来的也要算 */
function columnsOf(table: Element): Map<Element, number> {
    const at = new Map<Element, number>();
    const taken: number[] = [];
    for (const row of table.querySelectorAll("tr")) {
        let column = 0;
        for (const cell of row.children) {
            while (taken[column] > 0) taken[column++]--;
            at.set(cell, column);
            const { colSpan = 1, rowSpan = 1 } = cell as HTMLTableCellElement;
            for (let i = colSpan; i > 0; i--) taken[column++] = rowSpan - 1;
        }
        for (; column < taken.length; column++)
            if (taken[column] > 0) taken[column]--;
    }
    return at;
}

/** 列表里这一条的记号，由浏览器画的才要补；重排稿和 LaTeXML 都写在文字里 */
function bullet(item: Element): string {
    const list = item.parentElement;
    if (!list || list.matches("[class*='read-'], [class*='ltx_']")) return "";
    if (!(list instanceof HTMLOListElement)) return "• ";
    return `${(list.start || 1) + [...list.children].indexOf(item)}. `;
}

/** 算法里这一行缩进几层 */
const nesting = (line: HTMLElement): string =>
    "  ".repeat(Number(line.style.getPropertyValue("--depth")) || 0);

function read(root: Node, range: Range | null, only?: PaneSide): string {
    const to = new Writer();
    /** 在几层列表里 */
    let depth = 0;
    /** 正在写的表格里，要写的那些格子各在第几列 */
    let columns = new Map<Element, number>();

    /** 选区在这个节点里盖住的文字；没有选区就是全部 */
    const covered = (node: Node): string => {
        if (!range) return node.textContent ?? "";
        const part = document.createRange();
        part.selectNodeContents(node);
        if (range.compareBoundaryPoints(Range.START_TO_START, part) > 0)
            part.setStart(range.startContainer, range.startOffset);
        if (range.compareBoundaryPoints(Range.END_TO_END, part) < 0)
            part.setEnd(range.endContainer, range.endOffset);
        return part.toString();
    };

    const hidden = (box: Element): boolean => {
        const holder = box.parentElement;
        if (only && box.matches(HALF)) {
            // 两种语言写法一样的只写了一份，标的是中文
            if (only === "en" && holder?.matches(".read-one")) return false;
            const lang =
                box.getAttribute("lang") ?? box.getAttribute("data-in");
            return !lang?.startsWith(only);
        }
        if (holder?.matches("details:not([open])") && !box.matches("summary"))
            return true;
        return getComputedStyle(box).display === "none";
    };

    // ---------- 整个写出来的几种 ----------

    const formula = (box: Element): void => {
        // KaTeX 的 MathML 排在前面又看不见，只碰到它的不算选中
        const seen = box.querySelector(".katex-html") ?? box;
        if (!covered(seen).trim()) return;
        const tex = mathTexSync(box)?.tex;
        if (!tex) to.words(box.textContent ?? "");
        else if (mathIsInline(box)) to.write(`$${tex}$`, "x", "x");
        else to.write(`$$${tex}$$`);
    };

    const code = (box: Element): void => {
        const text = covered(box).replace(INVISIBLE, "");
        to.write(text.replace(/^\n+|\s+$/g, ""));
    };

    /** 正在写的那一行，和已经走到第几列 */
    let row: Element | null = null;
    let reached = 0;
    /** 这一格与同一行上一格之间隔几列 */
    const step = (cell: Element): number => {
        if (cell.parentElement !== row) reached = 0;
        row = cell.parentElement;
        const from = reached;
        reached = columns.get(cell)!;
        return reached - from;
    };
    const table = (box: Element): void => {
        const outer = columns;
        const picked = [...columnsOf(box)].filter(([cell]) =>
            covered(cell).trim(),
        );
        const first = Math.min(...picked.map(([, column]) => column));
        columns = new Map(picked.map(([cell, at]) => [cell, at - first]));
        inside(box);
        columns = outer;
    };

    // ---------- 逐层往里走 ----------

    /** 换行和空格；返回走完之后还欠几行 */
    const spacing = (box: Element): 0 | 1 | 2 => {
        // 同一段里被公式断开的几截、一对译文和原文、列表里的一项，都挨着写
        const close = depth > 0 || box.matches(".read-p p, .ltx_para p");
        const block = box.matches(APART);
        const lines = block && !close ? 2 : block || box.matches(LINE) ? 1 : 0;
        if (lines) to.apart(lines);
        // 对照时标题的原文另起一行
        else if (
            box.matches(".read-pair > [lang] ~ [lang]") &&
            !hidden(box.previousElementSibling!)
        )
            to.apart(1);
        if (box.matches(".gap-s, .read-remark")) to.gap();
        return lines;
    };

    /** 列表里的一项，算法里的一行 */
    const item = (box: HTMLElement): void => {
        to.head("  ".repeat(depth));
        // 从中间选起的那一项不补记号
        if (!range || !box.contains(range.startContainer)) to.head(bullet(box));
        const [first] = box.children;
        if (box.matches(".read-lines > *") && !first?.matches("i"))
            to.head(nesting(box));
        depth++;
        inside(box);
        depth--;
    };

    const element = (box: Element): void => {
        if (box.matches(SKIP)) return;
        if (box.matches(MATH)) return formula(box);
        if (hidden(box)) return;
        if (box.matches("br")) return to.apart(1);
        const lines = spacing(box);
        const { cell } = to;
        if (columns.has(box)) {
            to.tab(step(box));
            to.cell = true;
        }
        if (box.matches("pre")) code(box);
        else if (box.matches("table")) table(box);
        else if (box.matches(".read-math > .read-raw"))
            to.write(`$$${box.textContent}$$`);
        else if (box.matches(".read-mark, .read-lines > li > i")) {
            const mark = covered(box).trim();
            if (mark) to.head(`${mark} ${nesting(box.parentElement!)}`);
        } else if (box.matches("li")) item(box as HTMLElement);
        else inside(box);
        to.cell = cell;
        if (lines) to.apart(lines);
        if (box.matches(`.gap-e, ${LABEL}`)) to.gap();
    };

    const visit = (node: Node): void => {
        if (range && !range.intersectsNode(node)) return;
        if (node instanceof Element) return element(node);
        if (!(node instanceof Text)) return;
        const from = range?.startContainer === node ? range.startOffset : 0;
        const end = range?.endContainer === node ? range.endOffset : undefined;
        to.words(node.data.slice(from, end));
    };
    const inside = (box: Element): void => {
        for (const child of box.childNodes) visit(child);
    };

    visit(root);
    return to.out.trimEnd();
}

/** 选中的内容。公式只选到一部分时整个写出来 */
export function textIn(range: Range): string {
    if (range.collapsed) return "";
    const top = range.commonAncestorContainer;
    const box = top instanceof Element ? top : top.parentElement;
    if (!box) return "";
    // 选了同一行的几格时，要从整张表看起才知道各在第几列
    const table = box.closest("td, th") ? null : box.closest("table");
    return read(box.closest(MATH) ?? table ?? top, range);
}

/** 整个元素的文字；指明语言时，双语的地方只取那一种，藏着的也取 */
export const textOf = (box: Element, only?: PaneSide): string =>
    read(box, null, only);
