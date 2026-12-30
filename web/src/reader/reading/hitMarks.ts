// 画出查找命中的地方。用系统的高亮接口，不改动版面，字也跟着换色；老的 WebKit 没有这个接口，
// 就在文字下面垫色块。不用选区代替：一选中正文，输入框就丢了焦点，没法接着打字。

import { el } from "./dom";

const ALL = "read-find";
const NOW = "read-find-now";

export interface HitMarks {
    /** `now` 是正停着的那一处 */
    paint(all: readonly Range[], now: Range | undefined): void;
    clear(): void;
}

/** 高亮是整个窗口共用的，只收走自己放进去的 */
function highlights(registry: HighlightRegistry): HitMarks {
    const own = new Map<string, Highlight>();
    const put = (name: string, ranges: readonly Range[], priority: number) => {
        const mark = new Highlight(...ranges);
        mark.priority = priority;
        registry.set(name, mark);
        own.set(name, mark);
    };
    return {
        paint(all, now) {
            put(ALL, all, 0);
            put(NOW, now ? [now] : [], 1);
        },
        clear() {
            for (const [name, mark] of own)
                if (registry.get(name) === mark) registry.delete(name);
            own.clear();
        },
    };
}

function strips(page: () => HTMLElement): HitMarks {
    const layer = el("div", "read-hits");
    layer.setAttribute("aria-hidden", "true");
    let ranges: readonly Range[] = [];
    let current: Range | undefined;
    const draw = () => {
        const origin = page().getBoundingClientRect();
        const bars = (range: Range, name: string) =>
            [...range.getClientRects()].map((rect) => {
                const bar = el("i", name);
                bar.style.left = `${rect.left - origin.left}px`;
                bar.style.top = `${rect.top - origin.top}px`;
                bar.style.width = `${rect.width}px`;
                bar.style.height = `${rect.height}px`;
                return bar;
            });
        layer.replaceChildren(
            ...ranges.flatMap((range) => bars(range, "")),
            ...(current ? bars(current, "now") : []),
        );
    };
    let frame = 0;
    const redraw = () => {
        frame ||= requestAnimationFrame(() => {
            frame = 0;
            draw();
        });
    };
    let leave = () => {};
    /** 换了字号或窗口宽度，或者哪张宽表横着滑了，色块要跟着文字走 */
    const follow = (host: HTMLElement) => {
        const resized = new ResizeObserver(draw);
        resized.observe(host);
        host.addEventListener("scroll", redraw, true);
        return () => {
            resized.disconnect();
            host.removeEventListener("scroll", redraw, true);
            cancelAnimationFrame(frame);
            frame = 0;
        };
    };
    return {
        paint(all, now) {
            ranges = all;
            current = now;
            if (!layer.isConnected) {
                leave();
                page().prepend(layer);
                leave = follow(page());
            }
            draw();
        },
        clear() {
            leave();
            leave = () => {};
            layer.remove();
        },
    };
}

export function createHitMarks(page: () => HTMLElement): HitMarks {
    const registry = globalThis.CSS?.highlights;
    return registry && typeof Highlight === "function"
        ? highlights(registry)
        : strips(page);
}
