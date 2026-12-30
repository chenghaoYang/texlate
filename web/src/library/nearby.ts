// 长清单里只有画面附近的条目放内容，远处的只占着位置。几千篇的论文库，同时存在的内容
// 也只有几十篇，搜索、全选和换视图因此不随篇数变慢。

import { createSelector, createSignal } from "solid-js";

/** 从上往下排的一串条目里，先是不满足的，后是满足的；返回第一个满足的下标 */
function indexWhere(
    items: ArrayLike<Element>,
    test: (box: DOMRect) => boolean,
): number {
    let low = 0;
    let high = items.length;
    while (low < high) {
        const middle = (low + high) >> 1;
        if (test(items[middle].getBoundingClientRect())) high = middle;
        else low = middle + 1;
    }
    return low;
}

/** 从上往下第一个满足的，如露出来的第一篇；几千篇里也只量十来个的位置 */
export const firstWhere = <T extends Element>(
    items: ArrayLike<T>,
    test: (box: DOMRect) => boolean,
): T | undefined => items[indexWhere(items, test)];

const same = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean =>
    a.size === b.size && [...a].every((id) => b.has(id));

/**
 * items 按先后给出清单里的条目，id 在 data-paper 上。look 重新看一遍哪些在画面附近，
 * 滚动时、清单或版面变了之后调用；has 在渲染里读，只有进出画面的那几篇会重画。
 */
export function createNearby(
    page: () => HTMLElement,
    items: () => ArrayLike<HTMLElement>,
) {
    const [near, setNear] = createSignal<ReadonlySet<string>>(new Set(), {
        equals: same,
    });
    const look = () => {
        const all = items();
        const view = page().getBoundingClientRect();
        // 上下各多放一屏，滚到时已经画好
        const reach = window.innerHeight;
        const from = indexWhere(all, (box) => box.bottom > view.top - reach);
        const to = indexWhere(all, (box) => box.top >= view.bottom + reach);
        const edge = firstWhere(all, (box) => box.bottom > view.top);
        const before = edge?.getBoundingClientRect().top;
        setNear(
            new Set(
                Array.from(
                    { length: Math.max(0, to - from) },
                    (_, index) => all[from + index].dataset.paper!,
                ),
            ),
        );
        // 搜索时命中的章节让条目长高，放进或撤走上面的内容会推动画面，在这里补回来
        const moved = edge && edge.getBoundingClientRect().top - before!;
        if (moved) page().scrollTop += moved;
    };
    return {
        look,
        has: createSelector(near, (id: string, now) => now.has(id)),
    };
}
