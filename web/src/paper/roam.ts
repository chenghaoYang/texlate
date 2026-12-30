// 用方向键在页面上走动：能停的条目带 data-roam，按版面位置找那个方向上最近的一个。
// 速览开着时换篇也走同一套，只是只停在论文上。

import type { PaperCard } from "../api/client";
import type { Step, StepKey } from "../explore/papers";

export interface Box {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

const between = (low: number, high: number, from: number, to: number) =>
    Math.max(0, low - to, from - high);

/** 该去哪一个：先看那个方向上离得最近的，再看有没有对齐；没有时返回 −1 */
export function nearest(
    from: Box,
    boxes: readonly Box[],
    key: StepKey,
): number {
    const across = key === "ArrowLeft" || key === "ArrowRight";
    let best = -1;
    let least = Infinity;
    boxes.forEach((box, i) => {
        const gap =
            key === "ArrowUp"
                ? from.top - box.bottom
                : key === "ArrowDown"
                  ? box.top - from.bottom
                  : key === "ArrowLeft"
                    ? from.left - box.right
                    : box.left - from.right;
        if (gap < -4) return;
        const aside = across
            ? between(from.top, from.bottom, box.top, box.bottom)
            : between(from.left, from.right, box.left, box.right);
        // 横着走不换行，竖着走可以落到没有正对着的那一个
        if (across && aside > 0) return;
        const shift = across
            ? Math.abs(box.top - from.top)
            : Math.abs(box.left - from.left);
        const cost = gap + aside * 3 + shift * 0.2;
        if (cost < least) {
            least = cost;
            best = i;
        }
    });
    return best;
}

const papers = new WeakMap<Element, () => PaperCard>();
/** 登记停在这里时说的是哪一篇 */
export const enroll = (stop: Element, paper: () => PaperCard): void =>
    void papers.set(stop, paper);
export const paperAt = (stop: Element): PaperCard | undefined =>
    papers.get(stop)?.();

/** 停靠点往往只是条目里的标题键，比远近要用整个条目 */
export const frame = (stop: Element): Element =>
    stop.closest("article") ?? stop;

function neighbour(
    from: Element,
    key: StepKey,
    scope: ParentNode,
    only?: (stop: Element) => boolean,
): HTMLElement | undefined {
    const stops = [
        ...scope.querySelectorAll<HTMLElement>("[data-roam]"),
    ].filter((stop) => stop !== from && (!only || only(stop)));
    const boxes = stops.map((stop) => frame(stop).getBoundingClientRect());
    return stops[nearest(frame(from).getBoundingClientRect(), boxes, key)];
}

const ARROW = /^Arrow(Up|Down|Left|Right)$/;

/** 挂在页面的 onKeyDown 上 */
export function roam(e: KeyboardEvent & { currentTarget: Element }): void {
    if (!ARROW.test(e.key) || e.metaKey || e.altKey || e.ctrlKey) return;
    const from = (e.target as Element).closest("[data-roam]");
    const next = from && neighbour(from, e.key as StepKey, e.currentTarget);
    if (!next) return;
    e.preventDefault();
    next.focus({ preventScroll: true });
    frame(next).scrollIntoView({ block: "nearest", inline: "nearest" });
}

const KEYS: readonly StepKey[] = [
    "ArrowRight",
    "ArrowDown",
    "ArrowLeft",
    "ArrowUp",
];
/** 往每个方向看几步 */
const AHEAD = 2;

/** 往四周各走几步会遇到的，走法由 next 给出；没有路了就停 */
export function lookAround<T>(
    from: T,
    next: (from: T, key: StepKey) => T | undefined,
): T[] {
    const found = new Set<T>();
    for (const key of KEYS) {
        let at: T | undefined = from;
        for (let i = 0; i < AHEAD; i++) {
            at = next(at, key);
            if (at === undefined) break;
            found.add(at);
        }
    }
    found.delete(from);
    return [...found];
}

/** 从某个条目打开速览后，方向键接着走到同一页面里的别的论文 */
export function stepFrom(entry: Element): Step {
    const scope = entry.closest("main, dialog, [data-roam-scope]") ?? document;
    let at = entry.querySelector("[data-roam]") ?? entry;
    const next = (from: Element, key: StepKey): Element | undefined =>
        neighbour(from, key, scope, (stop) => papers.has(stop));
    const step: Step = (key) => {
        const to = next(at, key);
        if (!to) return undefined;
        at = to;
        const origin = frame(to);
        origin.scrollIntoView({ block: "nearest", inline: "nearest" });
        return { paper: papers.get(to)!(), origin };
    };
    step.near = () =>
        lookAround(at, next).flatMap((stop) => papers.get(stop)?.() ?? []);
    return step;
}
