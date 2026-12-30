// 把排好的文章读成一长串字，供查找用。文字被加粗、链接、公式和标点切得很碎，连起来才找得到
// 跨着几截的词；每一截从哪里开始都记着，找到之后换算回去。藏着的另一种语言不算在内。

import {
    fold,
    GAP,
    type Folded,
    type FindRules,
    type Span,
} from "../logic/findText";

/** 按钮、列表的记号、脚注号这些不是正文；两层色块里没有字 */
const SKIP =
    "button, wbr, .read-lost, .read-note, .read-mark, .read-count, .read-lines > li > i, " +
    ".ty-picked, .read-hits";
/** 小标题和编号，和后面的字之间隔着样式画的空 */
const LABEL = ".read-lead, .read-by, .read-no, .read-cap-no";
/** 两种语言各是一个这样的元素，写在同一行里也互不相干 */
const HALF = ".read-pair > [lang]";
const APART = `${HALF}, .read-remark`;
/** 换语言时藏起来的就是这几样 */
const HIDES = `${HALF}, .read-by`;
/** 这些标签里的字和两边连着，别的都自成一段 */
const INLINE = /^(?:A|B|CODE|EM|I|S|SPAN|STRONG|SUB|SUP|U)$/;
const INVISIBLE = /[\u00ad\u200b\u2060\ufeff]/g;

interface Leaf {
    node: Text;
    from: number;
}

export interface PageText {
    folded(rules: FindRules): Folded;
    /** 译块在这一长串里从哪里到哪里；被公式断开的算到最后一截 */
    passages: ReadonlyMap<number, Span>;
    range(span: Span): Range;
    /** 页面上的一处在这一长串里是第几个字；不在正文里时没有 */
    offsetOf(node: Node, offset: number): number | undefined;
    /** 选中的文字照查找时看到的样子写，拿它去查一定找得到；跨了几段只取第一段 */
    written(picked: Range): string;
}

export function readPage(root: HTMLElement): PageText {
    const leaves: Leaf[] = [];
    const passages = new Map<number, Span>();
    let whole = "";

    const add = (node: Text) => {
        if (!node.length) return;
        leaves.push({ node, from: whole.length });
        whole += node.data;
    };
    /** 公式排了两份，还夹着源码，只读看得见的那一份 */
    const formula = (box: HTMLElement) => {
        const shown = box.querySelector(".katex-html");
        if (!shown) return;
        const walker = document.createTreeWalker(shown, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) add(walker.currentNode as Text);
    };
    const visit = (node: Node): void => {
        if (node instanceof Text) return add(node);
        if (!(node instanceof HTMLElement) || node.matches(SKIP)) return;
        if (node.classList.contains("katex")) return formula(node);
        if (node.tagName === "BR") {
            whole += " ";
            return;
        }
        if (node.matches(HIDES) && getComputedStyle(node).display === "none")
            return;
        const apart = !INLINE.test(node.tagName) || node.matches(APART);
        if (apart) whole += GAP;
        const from = whole.length;
        node.childNodes.forEach(visit);
        if (node.dataset.chunk && whole.length > from) {
            const seq = Number(node.dataset.chunk);
            const known = passages.get(seq);
            passages.set(seq, { from: known?.from ?? from, to: whole.length });
        }
        if (apart) whole += GAP;
        else if (node.matches(LABEL)) whole += " ";
    };
    visit(root);

    /** 第一个从 `offset` 之后开始的文字节点 */
    const after = (offset: number): number => {
        let low = 0;
        let high = leaves.length;
        while (low < high) {
            const middle = (low + high) >>> 1;
            if (leaves[middle].from <= offset) low = middle + 1;
            else high = middle;
        }
        return low;
    };
    const copies = new Map<string, Folded>();

    return {
        passages,
        folded(rules) {
            const key = `${!!rules.caseSensitive} ${!!rules.matchDiacritics}`;
            let copy = copies.get(key);
            if (!copy) copies.set(key, (copy = fold(whole, rules)));
            return copy;
        },
        range({ from, to }) {
            const range = document.createRange();
            const next = after(from);
            let start = leaves[Math.max(next - 1, 0)];
            // 落在两截之间补上的空格里，就从后一截算起
            if (from >= start.from + start.node.length && leaves[next])
                start = leaves[next];
            const end = leaves[Math.max(after(to - 1) - 1, 0)];
            range.setStart(start.node, Math.max(from - start.from, 0));
            range.setEnd(end.node, Math.min(to - end.from, end.node.length));
            return range;
        },
        offsetOf(node, offset) {
            const leaf = leaves.find((one) => one.node === node);
            return leaf && leaf.from + offset;
        },
        written(picked) {
            let from: number | undefined;
            let to = 0;
            for (const { node, from: at } of leaves) {
                if (!picked.intersectsNode(node)) {
                    if (from === undefined) continue;
                    break;
                }
                const own = (box: Node, offset: number, other: number) =>
                    at + (box === node ? offset : other);
                from ??= own(picked.startContainer, picked.startOffset, 0);
                to = own(picked.endContainer, picked.endOffset, node.length);
            }
            const words = whole
                .slice(from ?? 0, to)
                .replace(INVISIBLE, "")
                .replace(/\s+/g, " ")
                .split(GAP);
            return words.map((part) => part.trim()).find(Boolean) ?? "";
        },
    };
}
