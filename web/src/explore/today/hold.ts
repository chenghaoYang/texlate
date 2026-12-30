// 上面的内容换了长短，正在看的下面留在原处。Chrome 自己会做，WebKit 不会。

/** below 的上沿在这个高度以上时，算正在看它 */
const WATCHED = 0.6;

/** above 的高度变了就补上滚动。返回撤下监听的函数 */
export function holdBelow(
    scroller: HTMLElement,
    above: Element,
    below: Element,
): () => void {
    const place = () =>
        below.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top;
    let last = place();
    const note = () => (last = place());
    const watch = new ResizeObserver(() => {
        // 已经到底时浏览器收短了滚动，below 没有动，差是零
        if (last < scroller.clientHeight * WATCHED)
            scroller.scrollTop += place() - last;
        note();
    });
    watch.observe(above);
    scroller.addEventListener("scroll", note, { passive: true });
    return () => {
        watch.disconnect();
        scroller.removeEventListener("scroll", note);
    };
}
