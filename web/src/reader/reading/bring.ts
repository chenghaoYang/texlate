// 把一处文字带到眼前：收起的先展开，在自己的框里横着滑的先滑过去，再滚到可见区中间一带。

import { calmMotion } from "../../motion/spring";
import { sightOf } from "../logic/sight";

/** 已经在可见区的这一段里，就不用滚 */
const HIGHEST = 0.2;
const LOWEST = 0.7;
/** 滚过去之后停在这里 */
const REST = 0.4;
/** 隔着这么多屏还一路滑过去，只会看花眼，直接换到那里 */
const FAR = 1.5;

/** 收着的那一块；浏览器量得出里面文字的位置，可人看不见。写在外面的标题不算收着 */
export function foldedIn(range: Range): HTMLDetailsElement | null {
    const at = range.startContainer.parentElement;
    const box = at?.closest<HTMLDetailsElement>("details:not([open])");
    return box && at?.closest("summary")?.parentElement !== box ? box : null;
}

export const topOf = (range: Range): number =>
    (range.getClientRects()[0] ?? range.getBoundingClientRect()).top;

/** 返回它停下来之后在窗口里的高度 */
export function bring(
    scroller: HTMLElement,
    range: Range,
    smooth: boolean,
): number {
    for (let shut = foldedIn(range); shut; shut = foldedIn(range))
        shut.open = true;
    const frame = range.startContainer.parentElement?.closest<HTMLElement>(
        ".read-frame, .read-math",
    );
    if (frame && frame.scrollWidth > frame.clientWidth) {
        const box = frame.getBoundingClientRect();
        const hit = range.getBoundingClientRect();
        if (hit.left < box.left || hit.right > box.right)
            frame.scrollLeft +=
                (hit.left + hit.right - box.left - box.right) / 2;
    }
    const sight = sightOf(scroller);
    const top = topOf(range);
    const part = (top - sight.top) / sight.height;
    if (part >= HIGHEST && part <= LOWEST) return top;
    const { scrollTop, scrollHeight, clientHeight } = scroller;
    const wanted = scrollTop + top - sight.top - sight.height * REST;
    const to = Math.min(Math.max(wanted, 0), scrollHeight - clientHeight);
    const near = Math.abs(to - scrollTop) < sight.height * FAR;
    scroller.scrollTo({
        top: to,
        behavior: smooth && near && !calmMotion() ? "smooth" : "auto",
    });
    return top - (to - scrollTop);
}
