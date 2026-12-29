// 比正文栏宽的公式和表格：先往两边伸出去，再略微缩小，还放不下就在自己的框里横着滑。

const SMALLEST = 0.85;
const WIDE = ".read-math, .read-frame";

/** 量一遍再改一遍，读写分开，几百个公式也只重排三次 */
export function fitWide(roots: readonly HTMLElement[]): void {
    const boxes = roots.flatMap((root) => [
        ...(root.matches(WIDE) ? [root] : []),
        ...root.querySelectorAll<HTMLElement>(WIDE),
    ]);
    if (!boxes.length) return;
    for (const box of boxes) {
        box.classList.remove("wide");
        box.style.removeProperty("--fit");
    }
    // 表格会先把文字折起来迁就栏宽，所以按完全不折的宽度判断
    for (const root of roots) root.classList.add("measuring");
    const over = boxes.filter((box) => box.scrollWidth > box.clientWidth + 1);
    for (const root of roots) root.classList.remove("measuring");
    for (const box of over) box.classList.add("wide");
    const still = over
        .map((box) => ({ box, ratio: box.clientWidth / box.scrollWidth }))
        .filter(({ ratio }) => ratio < 0.999);
    for (const { box, ratio } of still)
        box.style.setProperty(
            "--fit",
            Math.max(ratio - 0.003, SMALLEST).toFixed(3),
        );
}
