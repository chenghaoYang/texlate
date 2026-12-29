// 发问那一刻的动作：首页的字长成标题，输入框滑到底部；追问时新的一问升到窗口顶上。
// 先量好发问前的位置，页面换好以后从那里动过来。

import { play, SMOOTH } from "../../motion/spring";
import type { ComposerHandle } from "./Composer";

const slide = (el: Element, y: number) =>
    play(
        el,
        [{ transform: `translateY(${y}px)` }, { transform: "none" }],
        SMOOTH,
    );

/** 发问前调用；返回的函数在页面换好以后调用 */
export function rehearse({ box, field }: ComposerHandle) {
    const seat = box.getBoundingClientRect();
    const words = field.getBoundingClientRect();
    return {
        /** 从首页发问 */
        opening(title: Element) {
            slide(box, seat.bottom - box.getBoundingClientRect().bottom);
            const to = title.getBoundingClientRect();
            const [x, y] = [words.left - to.left, words.top - to.top];
            play(
                title,
                [
                    {
                        transformOrigin: "0 0",
                        transform: `translate(${x}px, ${y}px) scale(0.5)`,
                    },
                    { transformOrigin: "0 0", transform: "none" },
                ],
                SMOOTH,
            );
        },
        /** 接着上文追问；整列一起往上走，走得太远就直接到 */
        following(scroller: Element, column: Element) {
            const turn = column.lastElementChild;
            if (!turn) return;
            const from = turn.getBoundingClientRect().top;
            // 只滚这一页。scrollIntoView 会连外壳一起滚走
            scroller.scrollTop +=
                from -
                scroller.getBoundingClientRect().top -
                parseFloat(getComputedStyle(scroller).scrollPaddingTop || "0");
            const rise = from - turn.getBoundingClientRect().top;
            if (rise > 0 && rise < innerHeight) slide(column, rise);
        },
    };
}
