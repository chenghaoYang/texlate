// selection —— 选中文字的底色，按行画成整条。
//
// 浏览器按一个个小盒子涂：公式里每个符号各涂各的，高矮不一；收过空的标点和后面的字叠着，叠的
// 地方更深；中西之间的间隙是外边距，又空着没涂。这里不让它涂（见 selection.css），自己算出每
// 一行从哪里到哪里，整条垫在文字下面。表格一格一块、图整张罩一层，本来就对，还是它来涂。

import { onCleanup, onMount } from "solid-js";
import "./selection.css";

/** 一整条，窗口里的坐标 */
export interface Band {
    top: number;
    bottom: number;
    left: number;
    right: number;
}
/** 一行里选中的一小截 */
export interface Piece extends Band {
    /** 公式的盒子和文字不一样高，一行有多高不照它 */
    math?: boolean;
}

/** 一段文字里选中的几截拼成几行。`pitch` 是行高 */
export function linesOf(pieces: readonly Piece[], pitch: number): Band[] {
    const lines: (Band & { tall: number })[] = [];
    for (const { top, bottom, left, right, math } of pieces) {
        const middle = (top + bottom) / 2;
        let line = lines.at(-1);
        if (!line || middle < line.top || middle > line.bottom) {
            line = { top, bottom, left, right, tall: -1 };
            lines.push(line);
        }
        line.left = Math.min(line.left, left);
        line.right = Math.max(line.right, right);
        // 脚注号、代码比正文矮，照这一行里最高的一截来定
        const tall = math ? 0 : bottom - top;
        if (tall <= line.tall) continue;
        line.tall = tall;
        line.top = middle - pitch / 2;
        line.bottom = middle + pitch / 2;
    }
    lines.forEach((line, index) => {
        // 有大公式的一行更高，和上一行之间会空出一截
        const above = lines[index - 1];
        if (above && Math.abs(line.top - above.bottom) < pitch)
            line.top = above.bottom;
    });
    return lines;
}

/** 浏览器自己涂的，和不算文字的 */
const LEFT_OUT = "table, img, svg, canvas, button, input, .ty-picked";

/** 选区在 `page` 里要涂的几条，只算 `view` 这一段高度里的 */
function bandsOf(
    range: Range,
    page: Element,
    view: { top: number; bottom: number },
): Band[] {
    const bands: Band[] = [];
    const part = document.createRange();
    /** 选区在这个节点里盖住的那一截 */
    const covered = (node: Node): Range => {
        part.selectNodeContents(node);
        if (range.compareBoundaryPoints(Range.START_TO_START, part) > 0)
            part.setStart(range.startContainer, range.startOffset);
        if (range.compareBoundaryPoints(Range.END_TO_END, part) < 0)
            part.setEnd(range.endContainer, range.endOffset);
        return part;
    };
    /** 公式选到一部分就涂整个，复制出来的也是整个。藏着的 MathML 排在前面，只碰到它的不算 */
    const taken = (formula: Element): boolean => {
        const seen = formula.querySelector(".katex-html");
        return (
            !!seen &&
            range.intersectsNode(seen) &&
            covered(seen).toString().trim() !== ""
        );
    };
    /** 单独占一行的公式只涂到公式那么宽，编号另涂一块。放不下的在自己的框里滑，露出多少涂多少 */
    const displayed = (box: Element): void => {
        const { top, bottom } = box.getBoundingClientRect();
        const frame = box.parentElement!.getBoundingClientRect();
        for (const name of [".katex-base", ".katex-tag"]) {
            const rects = [...box.querySelectorAll(name)].map((one) =>
                one.getBoundingClientRect(),
            );
            const left = Math.max(
                Math.min(...rects.map((one) => one.left)),
                frame.left,
            );
            const right = Math.min(
                Math.max(...rects.map((one) => one.right)),
                frame.right,
            );
            if (left < right) bands.push({ top, bottom, left, right });
        }
    };
    const inside = (box: Element, pieces: Piece[]): void => {
        for (const node of box.childNodes) {
            if (!range.intersectsNode(node)) continue;
            if (node instanceof Text) {
                for (const rect of covered(node).getClientRects())
                    if (rect.width) pieces.push(rect);
            } else if (node instanceof Element && !node.matches(LEFT_OUT))
                element(node, pieces);
        }
    };
    const element = (box: Element, pieces: Piece[]): void => {
        // 收起来的参考文献也量得出位置
        if (!box.checkVisibility()) return;
        if (box.matches(".katex-display, .katex")) {
            if (!taken(box)) return;
            if (box.matches(".katex-display")) return displayed(box);
            for (const { top, bottom, left, right } of box.getClientRects())
                pieces.push({ top, bottom, left, right, math: true });
            return;
        }
        const { display, lineHeight } = getComputedStyle(box);
        if (display === "inline" || display === "contents")
            return inside(box, pieces);
        const { top, bottom } = box.getBoundingClientRect();
        if (bottom < view.top || top > view.bottom) return;
        const own: Piece[] = [];
        inside(box, own);
        bands.push(...linesOf(own, parseFloat(lineHeight)));
    };
    inside(page, []);
    return bands;
}

/**
 * 须在组件内调用。`page` 随着 `scroller` 滚动，要加上 `ty-sheet` 这个类名。选区变了、版面变
 * 了、滚到新的地方，都会重新画。
 */
export function paintSelection(
    scroller: () => HTMLElement,
    page: () => HTMLElement,
): void {
    const layer = document.createElement("div");
    layer.className = "ty-picked";
    layer.setAttribute("aria-hidden", "true");
    let frame = 0;
    /** 上一次画的时候滚到哪里 */
    let drawnAt = 0;

    const draw = () => {
        frame = 0;
        drawnAt = scroller().scrollTop;
        const selection = document.getSelection();
        const range =
            selection?.rangeCount && !selection.isCollapsed
                ? selection.getRangeAt(0)
                : null;
        const { top, bottom, height } = scroller().getBoundingClientRect();
        const bands = range?.intersectsNode(page())
            ? bandsOf(range, page(), {
                  top: top - height,
                  bottom: bottom + height,
              })
            : [];
        const origin = page().getBoundingClientRect();
        // 落在整个像素上，两行相接的地方才没有缝
        const snap = (length: number) =>
            Math.round(length * devicePixelRatio) / devicePixelRatio;
        while (layer.childElementCount > bands.length)
            layer.lastElementChild!.remove();
        bands.forEach((band, index) => {
            const strip = (layer.children[index] ??
                layer.appendChild(document.createElement("i"))) as HTMLElement;
            const y = snap(band.top - origin.top);
            const x = snap(band.left - origin.left);
            strip.style.top = `${y}px`;
            strip.style.left = `${x}px`;
            strip.style.height = `${snap(band.bottom - origin.top) - y}px`;
            strip.style.width = `${snap(band.right - origin.left) - x}px`;
        });
    };
    const soon = () => {
        frame ||= requestAnimationFrame(draw);
    };
    const again = () => {
        if (layer.childElementCount) soon();
    };
    const scrolled = () => {
        const { scrollTop, clientHeight } = scroller();
        if (Math.abs(scrollTop - drawnAt) > clientHeight / 2) again();
    };
    onMount(() => {
        const box = scroller();
        page().prepend(layer);
        const resized = new ResizeObserver(again);
        resized.observe(page());
        document.addEventListener("selectionchange", soon);
        box.addEventListener("scroll", scrolled, { passive: true });
        onCleanup(() => {
            cancelAnimationFrame(frame);
            resized.disconnect();
            document.removeEventListener("selectionchange", soon);
            box.removeEventListener("scroll", scrolled);
        });
    });
}
