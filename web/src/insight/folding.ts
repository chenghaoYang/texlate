// 早期的文字版大段都是字。全文不到一屏半时全摆出来；再长就从离结论最远的一节收起，收到放得下
// 为止，收起的各露三行。只在打开时定一次，读的时候不会自己变。

import { createEffect, createSignal, on } from "solid-js";
import type { InsightSection } from "../api/client";

type Name = InsightSection["name"];

/** 不超过这么多屏就全摆出来 */
const SCREENS = 1.5;
/** 收起来省不下两行的就不收 */
const WORTH = 60;
/** 证据里有图，最后才收 */
const ORDER: readonly Name[] = ["trust", "method", "evidence"];

/** 须在组件内调用；各节摆上页面以后才量得出有多长 */
export function createFolding(
    article: () => HTMLElement,
    /** 可以收的几节；换了一版时重新定 */
    foldable: () => readonly Name[],
) {
    const [folded, setFolded] = createSignal<readonly Name[]>([]);
    createEffect(
        on(foldable, (names) => {
            const root = article();
            const view = root.closest(
                ".ui-sheet-scroll, .insight-scroll, .insight-view",
            );
            const room = (view?.clientHeight ?? Infinity) * SCREENS;
            const closed = ORDER.filter((name) => {
                const before = root.offsetHeight;
                if (before <= room || !names.includes(name)) return false;
                // 收起一节才知道省下多少，所以先收再量
                const part = root.querySelector(`[data-part="${name}"]`)!;
                part.classList.add("insight-folded");
                if (before - root.offsetHeight >= WORTH) return true;
                part.classList.remove("insight-folded");
                return false;
            });
            setFolded(closed);
        }),
    );
    return {
        folded: (name: Name) => folded().includes(name),
        unfold: (name: Name) =>
            setFolded((now) => now.filter((one) => one !== name)),
    };
}
