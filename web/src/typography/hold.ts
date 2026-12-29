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

/** 盯住的地方，按可靠程度排列；`tops` 是它们原来的高度 */
interface Anchor {
    probes: Probe[];
    tops: (number | undefined)[];
    /** 上一次归位之后滚动条在哪里 */
    at: number;
}
const anchors = new WeakMap<HTMLElement, Anchor>();
const still = (scroller: HTMLElement, { at }: Anchor) =>
    Math.abs(scroller.scrollTop - at) <= 1;

/** 连着改几次而没有滚动过，一直盯着最初那个字，改回原样时一个像素也不差 */
function anchorOf(
    scroller: HTMLElement,
    spare?: () => Probe | undefined,
): Anchor {
    const last = anchors.get(scroller);
    if (last && still(scroller, last) && last.probes[0]?.() !== undefined)
        return last;
    const probes = [letter(scroller), spare?.()].filter((probe) => !!probe);
    const tops = probes.map((probe) => probe());
    return { probes, tops, at: scroller.scrollTop };
}

/**
 * 做一次会让全文重排的改动，读到的那一行留在原位。盯住的那个字可能随语言一起藏了起来，
 * 这时改用 `spare` 给出的办法。
 */
export function holdPlace(
    scroller: HTMLElement,
    change: () => void,
    spare?: () => Probe | undefined,
): void {
    const anchor = anchorOf(scroller, spare);
    anchors.set(scroller, anchor);
    const settle = () => {
        anchor.probes.some((probe, index) => {
            const now = probe();
            const top = anchor.tops[index];
            if (now === undefined || top === undefined) return false;
            scroller.scrollTop += now - top;
            return true;
        });
        anchor.at = scroller.scrollTop;
    };
    change();
    settle();
    let left = SETTLE_FRAMES;
    const again = () => {
        // 用户已经自己滚动，就不再拉回
        if (!still(scroller, anchor)) return;
        settle();
        if (--left) requestAnimationFrame(again);
        else
            void document.fonts?.ready.then(() => {
                if (still(scroller, anchor)) settle();
            });
    };
    requestAnimationFrame(again);
}
