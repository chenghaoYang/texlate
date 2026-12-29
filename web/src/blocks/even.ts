// 正文什么时候两端对齐：一栏够宽，而且除最后一行外每行都快排满了。
//
// 行尾放不下的长词和出处标签不能拆开，会整个落到下一行，上一行就空出一截。两端对齐
// 会把这一截摊进每个字之间，整行变得稀稀落落，所以有这种行的段落靠左。

import { onCleanup } from "solid-js";

/** 一栏至少要放得下这么多汉字 */
const COLUMN = 30;
/** 一行空出的部分不超过栏宽的这个比例，摊开以后看不出来 */
const LOOSE = 0.05;

type Box = Pick<DOMRect, "top" | "bottom" | "right" | "width">;

/** 按每行文字的位置判断这一段能不能两端对齐。`size` 是字号 */
export function isEven(column: Box, size: number, texts: Box[]): boolean {
    if (column.width < COLUMN * size) return false;
    const lines: { right: number; bottom: number }[] = [];
    for (const { top, bottom, right, width } of texts) {
        if (!width) continue;
        const line = lines.at(-1);
        if (line && (top + bottom) / 2 < line.bottom)
            line.right = Math.max(line.right, right);
        else lines.push({ right, bottom });
    }
    return lines
        .slice(0, -1)
        .every((line) => column.right - line.right <= LOOSE * column.width);
}

function textsOf(p: HTMLElement): Box[] {
    const range = document.createRange();
    range.selectNodeContents(p);
    return [...range.getClientRects()];
}

/** 先全部靠左，再一起量，最后一起改：一篇文章只排两次版 */
function settle(paragraphs: HTMLElement[]): void {
    for (const p of paragraphs) p.classList.remove("bk-even");
    const even = paragraphs.filter((p) =>
        isEven(
            p.getBoundingClientRect(),
            parseFloat(getComputedStyle(p).fontSize),
            textsOf(p),
        ),
    );
    for (const p of even) p.classList.add("bk-even");
}

let watch: ResizeObserver | undefined;

/** 段落出现时、栏宽变了时，重新决定它怎么对齐 */
export function keepEven(p: HTMLElement): void {
    watch ??= new ResizeObserver((entries) =>
        settle(entries.map((entry) => entry.target as HTMLElement)),
    );
    watch.observe(p);
    onCleanup(() => watch?.unobserve(p));
}
