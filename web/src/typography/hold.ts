// 改字号、换语言都会让全文重排。这里盯住正在读的那个字，改完马上把它拉回原处，浏览器自带的
// 滚动锚定管不到这种情况。

type Probe = () => number | undefined;

/** 滚动区正中、`line` 那么高的一点；不写就取上方三分之一处 */
function pointIn(scroller: HTMLElement, line?: number) {
    const { left, top, width, height } = scroller.getBoundingClientRect();
    const x = left + width / 2;
    return { x, y: line ?? top + height / 3, last: top + height * 0.8 };
}

/** 盯住 `line` 那一行里的一个字，返回量它高度的办法；从那里往下都没有文字时没有 */
function letter(scroller: HTMLElement, line?: number): Probe | undefined {
    const { x, y: from, last } = pointIn(scroller, line);
    for (let y = from; y < last; y += 16) {
        const hit = document.caretPositionFromPoint?.(x, y);
        const node = hit?.offsetNode;
        if (!(node instanceof Text) || !scroller.contains(node)) continue;
        const at = Math.max(0, Math.min(hit!.offset, node.length - 1));
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + 1);
        return () => range.getClientRects()[0]?.top;
    }
}

/** 那里是一张大图，没有字，就盯住图 */
function picture(scroller: HTMLElement, line?: number): Probe | undefined {
    const { x, y } = pointIn(scroller, line);
    const hit = document.elementFromPoint?.(x, y);
    if (!hit || !scroller.contains(hit)) return;
    return () =>
        hit.isConnected ? hit.getBoundingClientRect().top : undefined;
}

/** 字体晚到或图片刚量出尺寸，都在这几帧里补上 */
const SETTLE_FRAMES = 3;

/** 盯住的地方，按可靠程度排列；`tops` 是它们原来的高度 */
interface Anchor {
    probes: Probe[];
    tops: (number | undefined)[];
    /** 上一次归位之后滚动条在哪里 */
    at: number;
    line?: number;
}
const anchors = new WeakMap<HTMLElement, Anchor>();
const still = (scroller: HTMLElement, { at }: Anchor) =>
    Math.abs(scroller.scrollTop - at) <= 1;

/**
 * 连着改几次而没有滚动、也没有换一段读，就一直盯着最初那个字，改回原样时一个像素也不差。
 * 停在最顶上时不盯：题目长高了也还是停在顶上。
 */
function anchorOf(
    scroller: HTMLElement,
    spare?: () => Probe | undefined,
    line?: number,
): Anchor {
    const last = anchors.get(scroller);
    const same = last && last.line === line && still(scroller, last);
    if (same && last.probes[0]?.() !== undefined) return last;
    const at = scroller.scrollTop;
    const probes =
        at < 1 && line === undefined
            ? []
            : [letter, spare, picture]
                  .map((find) => find?.(scroller, line))
                  .filter((probe) => !!probe);
    return { probes, tops: probes.map((probe) => probe()), at, line };
}

/**
 * 做一次会让全文重排的改动，读到的那一行留在原位。`line` 是那一行在窗口里的高度，不写就取
 * 上方三分之一处；盯住的那个字可能随语言一起藏了起来，这时改用 `spare` 给出的办法。
 */
export function holdPlace(
    scroller: HTMLElement,
    change: () => void,
    spare?: () => Probe | undefined,
    line?: number,
): void {
    const anchor = anchorOf(scroller, spare, line);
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
