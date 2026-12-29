// 封面多的时候按需作画：进入视野附近才通知，视野外的排队，一帧只画几张。

type Report = (near: boolean, visible: boolean) => void;

const reports = new WeakMap<Element, Report>();
let watcher: IntersectionObserver | undefined;

/** 视野上下多留的距离，滚动时画面已经备好 */
const MARGIN = 480;

export function inSight(el: Element): boolean {
    const { top, bottom } = el.getBoundingClientRect();
    return top < window.innerHeight && bottom > 0;
}

/** 元素进出视野附近时通知；返回取消函数 */
export function nearby(el: Element, report: Report): () => void {
    if (typeof IntersectionObserver === "undefined") {
        report(true, true);
        return () => {};
    }
    watcher ??= new IntersectionObserver(
        (entries) => {
            for (const {
                target,
                isIntersecting,
                boundingClientRect,
            } of entries)
                reports.get(target)?.(
                    isIntersecting,
                    boundingClientRect.top < window.innerHeight &&
                        boundingClientRect.bottom > 0,
                );
        },
        { rootMargin: `${MARGIN}px` },
    );
    reports.set(el, report);
    watcher.observe(el);
    return () => {
        reports.delete(el);
        waiting.delete(el);
        watcher?.unobserve(el);
    };
}

const waiting = new Map<Element, () => void>();
/** 一帧里花在补画上的时间上限，毫秒 */
const BUDGET = 8;

/** 排队到空闲的帧里执行；同一元素只保留最后一次 */
export function whenIdle(el: Element, job: () => void) {
    if (!waiting.size) requestAnimationFrame(flush);
    waiting.set(el, job);
}

function flush() {
    const end = performance.now() + BUDGET;
    for (const [el, job] of waiting) {
        waiting.delete(el);
        job();
        if (performance.now() > end) break;
    }
    if (waiting.size) requestAnimationFrame(flush);
}
