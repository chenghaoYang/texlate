// 在左边的原文上标出引用的句子：等那一页到了眼前，把它们涂黄，再滚到顺眼的高度。
// pdf.js 重画页面时会清掉页里的东西，标记没了就补上。

import { api, type PassageSpot } from "../api/client";
import { calmMotion } from "../motion/spring";
import type { Spot } from "./column";

type Line = PassageSpot["lines"][number];

/** 打开阅读器、载入文件、翻到那一页都算在内，最多等这么久 */
const PATIENCE_MS = 12_000;
/** 页面连续这么多帧没动，才算翻到了 */
const STILL_FRAMES = 3;
/** 这句话在窗格的这一段里就不必再滚，否则滚到三成高的地方 */
const COMFORT = { from: 0.12, to: 0.78, at: 0.3 };

const pageOf = (page: number) =>
    document.querySelector<HTMLElement>(
        `[data-side="original"] .page[data-page-number="${page}"]`,
    );
const viewOf = (page?: HTMLElement | null) =>
    page?.closest<HTMLElement>(".pdf-container");

/** 原文的这一页是否至少有一部分在眼前 */
export function pageInView(number: number): boolean {
    const page = pageOf(number);
    const box = page?.getBoundingClientRect();
    const view = viewOf(page)?.getBoundingClientRect();
    return (
        !!box?.width && !!view && box.bottom > view.top && box.top < view.bottom
    );
}

function draw(lines: Line[]): HTMLElement {
    const mark = document.createElement("div");
    mark.className = "insight-mark";
    mark.setAttribute("aria-hidden", "true");
    for (const line of lines) {
        const bar = document.createElement("i");
        for (const side of ["left", "top", "width", "height"] as const)
            bar.style[side] = `${line[side] * 100}%`;
        mark.append(bar);
    }
    return mark;
}

/** 垫在文字层下面，选字和链接不受影响 */
const attach = (mark: HTMLElement, page: HTMLElement) =>
    page.insertBefore(
        mark,
        page.querySelector(":scope > .textLayer, :scope > .annotationLayer"),
    );

function reveal(page: HTMLElement, line: Line, smooth: boolean): void {
    const view = viewOf(page);
    if (!view) return;
    const at = page.getBoundingClientRect();
    const frame = view.getBoundingClientRect();
    const top = at.top - frame.top + line.top * at.height;
    const left = at.left - frame.left + line.left * at.width;
    const height = view.clientHeight;
    const high = top < COMFORT.from * height || top > COMFORT.to * height;
    const wide = left < 0 || left > view.clientWidth * 0.8;
    if (!high && !wide) return;
    view.scrollTo({
        top: view.scrollTop + (high ? top - COMFORT.at * height : 0),
        left: view.scrollLeft + (wide ? left - 24 : 0),
        behavior: smooth && !calmMotion() ? "smooth" : "auto",
    });
}

/** 已经带人看过的那一处：换个视图回来只补上标记，不再滚动 */
let visited: Spot | undefined;

/** 标出一处出处，返回撤掉它的办法；这一页上找不到那几句时只翻页，不标 */
export function spotlight(spot: Spot): () => void {
    const { taskId, target, also } = spot;
    const number = target.page;
    if (!number) return () => {};
    const passages = Promise.all(
        [target, ...also].map(({ quote }) =>
            api
                .passage(taskId, number, quote)
                .then(({ lines }) => lines)
                .catch((): Line[] => []),
        ),
    );
    const near = pageInView(number);
    const deadline = performance.now() + PATIENCE_MS;
    let alive = true;
    let frame = 0;
    let still = 0;
    let last = Number.NaN;
    let mark: HTMLElement | undefined;
    const watch = new MutationObserver(() => {
        const page = pageOf(number);
        if (mark && page && !page.contains(mark)) attach(mark, page);
    });

    const show = async () => {
        const found = (await passages).flat();
        const page = pageOf(number);
        if (!alive || !found.length || !page) return;
        mark = draw(found);
        attach(mark, page);
        if (visited !== spot) reveal(page, found[0], near);
        visited = spot;
        const view = viewOf(page);
        if (view) watch.observe(view, { childList: true, subtree: true });
    };
    const wait = () => {
        const top = pageInView(number)
            ? pageOf(number)!.getBoundingClientRect().top
            : Number.NaN;
        still = top === last ? still + 1 : 0;
        last = top;
        if (still >= STILL_FRAMES) void show();
        else if (performance.now() < deadline)
            frame = requestAnimationFrame(wait);
    };
    wait();

    return () => {
        alive = false;
        cancelAnimationFrame(frame);
        watch.disconnect();
        mark?.remove();
    };
}
