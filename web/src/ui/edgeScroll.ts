// edgeScroll —— 拖着东西靠近滚动区的上下边缘时自动滚动，越靠边越快。
// WebKit 不会自己做，侧栏与论文网格都要挂上。

/** 边缘区取滚动区高度的这么多，且不超过这么多像素 */
const PART = 0.2;
const MOST = 80;
/** 贴着边时每毫秒滚动的像素，即每秒 1200 */
const SPEED = 1.2;
/** 这么久没有新的 dragover，就是拖出去或放下了 */
const QUIET_MS = 600;

/** 返回撤下监听的函数 */
export function edgeScroll(el: HTMLElement): () => void {
    let y = 0;
    let heard = 0;
    let last = 0;
    let rest = 0;
    let frame = 0;

    const stop = () => {
        cancelAnimationFrame(frame);
        frame = 0;
        rest = 0;
    };
    const step = (now: number) => {
        if (now - heard > QUIET_MS) return stop();
        const { top, bottom } = el.getBoundingClientRect();
        const zone = Math.min((bottom - top) * PART, MOST);
        const deep =
            y < top + zone ? y - top - zone : Math.max(0, y - bottom + zone);
        const pull = Math.max(-1, Math.min(1, deep / zone));
        rest = pull && rest + pull * SPEED * Math.min(now - last, 32);
        // scrollTop 只认整数，零头攒到下一帧
        const whole = Math.trunc(rest);
        if (whole) el.scrollTop += whole;
        rest -= whole;
        last = now;
        frame = requestAnimationFrame(step);
    };
    const over = (e: DragEvent) => {
        y = e.clientY;
        heard = performance.now();
        if (frame) return;
        last = heard;
        frame = requestAnimationFrame(step);
    };

    el.addEventListener("dragover", over, true);
    window.addEventListener("dragend", stop, true);
    window.addEventListener("drop", stop, true);
    return () => {
        stop();
        el.removeEventListener("dragover", over, true);
        window.removeEventListener("dragend", stop, true);
        window.removeEventListener("drop", stop, true);
    };
}
