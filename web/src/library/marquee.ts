// 框选：从空白处拖出一个框，碰到的条目算选中；指针靠近上下边缘时页面跟着滚。
// 只点一下、没有拖开的，算「点空白处」。

/** 超过这么多像素才算拖动 */
const START_PX = 4;
/** 离上下边缘这么近就开始滚动，越近越快 */
const EDGE_PX = 56;

/** 这些元素自己要接收点击，不算空白处 */
const CONTROLS =
    "[data-paper], a, button, input, label, select, textarea, .ui-bar, .ui-shelf-track, .lib-bar";

export interface MarqueeEvents {
    items(): Iterable<HTMLElement>;
    /** 开始拖框；more 表示按着 ⇧ 或 ⌘，在原有选中上追加 */
    start(more: boolean): void;
    /** 框变了，给出碰到的元素 */
    cover(hits: HTMLElement[]): void;
    /** 点了一下空白处 */
    click(): void;
    /** 拖到一半按了 Esc */
    cancel(): void;
}

interface Point {
    x: number;
    y: number;
}

export function bindMarquee(page: HTMLElement, on: MarqueeEvents): () => void {
    let stop = () => {};

    const down = (e: PointerEvent) => {
        if (e.button !== 0 || e.pointerType !== "mouse") return;
        if ((e.target as Element).closest(CONTROLS)) return;
        const view = page.getBoundingClientRect();
        // 滚动条也在这个元素里，按在它上面不是框选
        if (e.clientX >= view.left + page.clientWidth) return;

        // 坐标都以页面内容为准，滚动之后框仍然钉在原来的内容上
        const inPage = (x: number, y: number): Point => ({
            x: x - view.left + page.scrollLeft,
            y: y - view.top + page.scrollTop,
        });
        const from = inPage(e.clientX, e.clientY);
        let at = { x: e.clientX, y: e.clientY };
        let box: HTMLElement | undefined;
        let frame = 0;

        const draw = () => {
            frame = 0;
            if (!box) return;
            const near = Math.max(
                view.top + EDGE_PX - at.y,
                at.y - (view.bottom - EDGE_PX),
            );
            if (near > 0) {
                const dir = at.y < view.top + EDGE_PX ? -1 : 1;
                const before = page.scrollTop;
                page.scrollTop += (dir * Math.min(near, EDGE_PX)) / 4;
                if (page.scrollTop !== before) again();
            }
            const to = inPage(at.x, at.y);
            const left = Math.min(from.x, to.x);
            const top = Math.min(from.y, to.y);
            const right = Math.max(from.x, to.x);
            const bottom = Math.max(from.y, to.y);
            Object.assign(box.style, {
                left: `${left}px`,
                top: `${top}px`,
                width: `${right - left}px`,
                height: `${bottom - top}px`,
            });
            on.cover(
                [...on.items()].filter((el) => {
                    const rect = el.getBoundingClientRect();
                    const a = inPage(rect.left, rect.top);
                    return (
                        a.x < right &&
                        a.x + rect.width > left &&
                        a.y < bottom &&
                        a.y + rect.height > top
                    );
                }),
            );
        };
        const again = () => {
            frame ||= requestAnimationFrame(draw);
        };
        const move = (next: PointerEvent) => {
            at = { x: next.clientX, y: next.clientY };
            if (!box) {
                const far = Math.hypot(at.x - e.clientX, at.y - e.clientY);
                if (far <= START_PX) return;
                box = document.createElement("div");
                box.className = "lib-marquee";
                page.append(box);
                on.start(e.shiftKey || e.metaKey);
            }
            again();
        };
        const up = () => {
            const dragged = !!box;
            stop();
            if (!dragged && !e.shiftKey && !e.metaKey) on.click();
        };
        const escape = (key: KeyboardEvent) => {
            if (key.key !== "Escape" || !box) return;
            key.preventDefault();
            key.stopPropagation();
            stop();
            on.cancel();
        };
        // 拖框时浏览器会顺带选中路过的文字
        const plain = (event: Event) => event.preventDefault();
        stop();
        stop = () => {
            cancelAnimationFrame(frame);
            box?.remove();
            window.removeEventListener("selectstart", plain);
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
            window.removeEventListener("pointercancel", up);
            window.removeEventListener("keydown", escape, true);
            stop = () => {};
        };
        window.addEventListener("selectstart", plain);
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
        window.addEventListener("pointercancel", up);
        window.addEventListener("keydown", escape, true);
    };

    page.addEventListener("pointerdown", down);
    return () => {
        stop();
        page.removeEventListener("pointerdown", down);
    };
}
