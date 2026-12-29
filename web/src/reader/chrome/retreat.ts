// 重排时工具栏自己让开：人往下读就收起，往回滚、指针移到窗口顶上、焦点进到栏里，它就回来。
// 回到上次的位置、点目录跳过去，页面也会滚，但那不是在往下读，不收。

import { createEffect, createSignal, onCleanup } from "solid-js";
import { overlayOpen } from "../../ui/keys";

/** 接着往下滚过这么远才收起，回弹和手指的抖动不算 */
const AWAY = 24;
/** 往回滚这么远就回来 */
const BACK = 12;
/** 指针离窗口顶端这么近也回来，比工具栏本身再宽一些 */
const REACH = 64;
/** 滚轮或翻页键之后这么久以内的滚动，算是人滚的，单位毫秒 */
const MEANT = 500;
const SCROLL_KEYS = /^( |Arrow(Up|Down)|Page(Up|Down)|Home|End)$/;

/** 须在组件内调用；scroller 为空表示这个视图里不收起。返回现在是否让开了 */
export function createRetreat(
    scroller: () => HTMLElement | undefined,
    bar: () => HTMLElement | undefined,
) {
    const [away, setAway] = createSignal(false);
    createEffect(() => {
        const page = scroller();
        if (!page) return void setAway(false);
        let last = page.scrollTop;
        /** 朝同一个方向已经滚过的距离，往下为正 */
        let run = 0;
        let near = false;
        let meant = -Infinity;

        const busy = () =>
            near ||
            overlayOpen() ||
            !!bar()?.querySelector(":focus-visible, [aria-expanded='true']");
        const onScroll = () => {
            const by = page.scrollTop - last;
            last = page.scrollTop;
            run = Math.sign(by) === Math.sign(run) ? run + by : by;
            if (last < AWAY || run < -BACK) setAway(false);
            else if (performance.now() - meant > MEANT) run = 0;
            else if (run > AWAY && !busy()) setAway(true);
        };
        const onWheel = () => (meant = performance.now());
        const onKey = (e: KeyboardEvent) => {
            if (SCROLL_KEYS.test(e.key)) meant = performance.now();
        };
        const onMove = (e: PointerEvent) => {
            const { left, right } = page.getBoundingClientRect();
            near = e.clientY < REACH && e.clientX >= left && e.clientX <= right;
            if (near) setAway(false);
        };
        const onFocus = (e: FocusEvent) => {
            if (e.target instanceof Node && bar()?.contains(e.target))
                setAway(false);
        };
        page.addEventListener("scroll", onScroll, { passive: true });
        page.addEventListener("wheel", onWheel, { passive: true });
        window.addEventListener("keydown", onKey, true);
        window.addEventListener("pointermove", onMove, { passive: true });
        window.addEventListener("focusin", onFocus);
        onCleanup(() => {
            page.removeEventListener("scroll", onScroll);
            page.removeEventListener("wheel", onWheel);
            window.removeEventListener("keydown", onKey, true);
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("focusin", onFocus);
        });
    });
    return away;
}
