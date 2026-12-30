// 拖动论文时指针下的样子：最多三张封面叠成一摞，右上角写总数。

const WIDTH = 78;
const HEIGHT = Math.round((WIDTH * 22) / 17);

/** 把页面上的封面画进一张小图；图片已经解码，不必等加载。没有封面的是一张白纸 */
function miniature(cover: Element | undefined): HTMLElement {
    const card = document.createElement("span");
    card.className = "lib-stack-card";
    const image = cover?.querySelector("img");
    if (image?.complete && image.naturalWidth) {
        const canvas = document.createElement("canvas");
        const scale = window.devicePixelRatio || 1;
        canvas.width = WIDTH * scale;
        canvas.height = HEIGHT * scale;
        const tall = (image.naturalWidth * HEIGHT) / WIDTH;
        canvas
            .getContext("2d")
            ?.drawImage(
                image,
                0,
                0,
                image.naturalWidth,
                Math.min(tall, image.naturalHeight),
                0,
                0,
                canvas.width,
                canvas.height,
            );
        card.append(canvas);
    } else if (cover) card.append(cover.cloneNode(true));
    return card;
}

/** 给这次拖动换上一摞封面；covers 是画出来了的那些，第一张在最上面 */
export function dragStack(
    e: DragEvent,
    covers: readonly Element[],
    total: number,
): void {
    if (!e.dataTransfer?.setDragImage) return;
    const stack = document.createElement("div");
    stack.className = "lib-stack";
    for (let depth = Math.min(3, total) - 1; depth >= 0; depth--) {
        const card = miniature(covers[depth]);
        card.style.transform = `translate(${depth * 4}px, ${depth * 4}px) rotate(${depth * 2}deg)`;
        stack.append(card);
    }
    if (total > 1) {
        const badge = document.createElement("b");
        badge.textContent = String(total);
        stack.append(badge);
    }
    document.body.append(stack);
    e.dataTransfer.setDragImage(stack, WIDTH / 2, HEIGHT * 0.7);
    // 系统在本次事件之后才截图，下一帧再撤
    requestAnimationFrame(() => setTimeout(() => stack.remove(), 0));
}
