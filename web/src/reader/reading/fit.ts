// 比正文栏宽的公式和表格：先往两边伸出去，再略微缩小。表格还放不下，就收紧列距、让短的文字
// 格子也折行；这样仍放不下，才用满右边、在自己的框里横着滑。数字始终写在一行里。

const SMALLEST = 0.85;
const WIDE = ".read-math, .read-frame";

const spills = (box: HTMLElement) => box.scrollWidth > box.clientWidth + 1;

/** 量一遍再改一遍，读写分开，几百个公式也只重排几次 */
export function fitWide(roots: readonly HTMLElement[]): void {
    const boxes = roots.flatMap((root) => [
        ...(root.matches(WIDE) ? [root] : []),
        ...root.querySelectorAll<HTMLElement>(WIDE),
    ]);
    if (!boxes.length) return;
    for (const box of boxes) {
        box.classList.remove("wide", "tight", "slides");
        box.style.removeProperty("--fit");
    }
    // 表格会先把文字折起来迁就栏宽，所以按完全不折的宽度判断
    for (const root of roots) root.classList.add("measuring");
    const over = boxes.filter(spills);
    for (const root of roots) root.classList.remove("measuring");
    for (const box of over) box.classList.add("wide");
    const still = over
        .filter(spills)
        .map((box) => ({ box, ratio: box.clientWidth / box.scrollWidth }));
    for (const { box, ratio } of still) {
        box.style.setProperty(
            "--fit",
            Math.max(ratio - 0.003, SMALLEST).toFixed(3),
        );
        box.classList.toggle("tight", ratio < SMALLEST);
    }
    // 收紧了还是要滑，就不必再把名字拆成两行
    const slides = still.map(({ box }) => box).filter(spills);
    for (const box of slides) box.classList.replace("tight", "slides");
}

/** 字体晚到会把表格撑宽：有没有还能再缩却已经放不下的 */
export const outgrown = (root: HTMLElement): boolean =>
    [...root.querySelectorAll<HTMLElement>(WIDE)].some(
        (box) =>
            spills(box) &&
            Number(box.style.getPropertyValue("--fit") || 1) > SMALLEST,
    );
