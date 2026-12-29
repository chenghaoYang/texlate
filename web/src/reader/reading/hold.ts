// 改字号、换语言都会让全文重排。这里盯住窗口上方三分之一处的那个字，改完马上把它拉回原处，
// 浏览器自带的滚动锚定管不到这种情况。

type Probe = () => number | undefined;

/** 盯住阅读线附近的一个字，返回量它高度的办法；那里没有文字时没有 */
function letter(scroller: HTMLElement): Probe | undefined {
    const box = scroller.getBoundingClientRect();
    for (let y = box.height / 3; y < box.height * 0.8; y += 16) {
        const hit = document.caretPositionFromPoint?.(
            box.left + box.width / 2,
            box.top + y,
        );
        const node = hit?.offsetNode;
        if (!(node instanceof Text) || !scroller.contains(node)) continue;
        const at = Math.max(0, Math.min(hit!.offset, node.length - 1));
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + 1);
        return () => range.getClientRects()[0]?.top;
    }
}

/** 字体晚到或图片刚量出尺寸，都在这几帧里补上 */
const SETTLE_FRAMES = 3;

/**
 * 做一次会让全文重排的改动，读到的那一行留在原位。盯住的那个字可能随语言一起藏了起来，
 * 这时改用 `spare` 给出的办法。
 */
export function holdPlace(
    scroller: HTMLElement,
    change: () => void,
    spare?: () => Probe | undefined,
): void {
    const probes = [letter(scroller), spare?.()].filter((probe) => !!probe);
    const before = probes.map((probe) => probe());
    const settle = () => {
        probes.some((probe, at) => {
            const now = probe();
            if (now === undefined || before[at] === undefined) return false;
            scroller.scrollTop += now - before[at];
            return true;
        });
    };
    change();
    settle();
    let left = SETTLE_FRAMES;
    let last = scroller.scrollTop;
    const mine = () => Math.abs(scroller.scrollTop - last) <= 1;
    const again = () => {
        // 用户已经自己滚动，就不再拉回
        if (!mine()) return;
        settle();
        last = scroller.scrollTop;
        if (--left) requestAnimationFrame(again);
        else
            void document.fonts?.ready.then(() => {
                if (mine()) settle();
            });
    };
    requestAnimationFrame(again);
}
