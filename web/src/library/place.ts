// 论文库的滚动位置。每张清单记住最上面露出的那一篇，读完一篇回来、换了视图或封面大小、
// 清掉搜索以后，它还在原来的高度。

import { createEffect, createMemo, on, onCleanup, onMount } from "solid-js";
import { hrefOf, navSeq, route } from "../router";
import { taskStore } from "../stores/tasks";
import { itemOf, type Desk } from "./desk";
import { firstWhere } from "./nearby";
import { layout, size } from "./view";

/** 工具栏盖在内容上面的高度 */
export const TOOLBAR = 52;
/** 滚动停下来这么久才记，毫秒 */
const SETTLE = 120;

/** 每张清单最上面露出的那一篇和它离顶部多远 */
const places = new Map<string, { id: string; offset: number }>();
export const resetPlaces = (): void => places.clear();

export function keepPlace(page: () => HTMLElement, desk: Desk): void {
    /** 此刻是哪一张清单。地址改写过而清单没变时不算换了一张 */
    const sheet = createMemo(
        () => {
            const [group, query] = [desk.scope(), desk.query().trim()];
            const key = [group, query, desk.order(), ...desk.tags()].join("\n");
            return { group, query, key };
        },
        undefined,
        { equals: (a, b) => a.key === b.key },
    );
    const topOf = (el: Element) =>
        el.getBoundingClientRect().top - page().getBoundingClientRect().top;

    const store = () => {
        const { top } = page().getBoundingClientRect();
        const first =
            page().scrollTop > 0
                ? firstWhere(
                      page().querySelectorAll<HTMLElement>("[data-paper]"),
                      (box) => box.bottom > top,
                  )
                : undefined;
        if (first)
            places.set(sheet().key, {
                id: first.dataset.paper!,
                offset: topOf(first),
            });
        else places.delete(sheet().key);
    };
    /** 回到记着的地方；没记过，或那一篇已经不在清单里时返回 false */
    const restore = (): boolean => {
        const place = places.get(sheet().key);
        const el = place && itemOf(place.id);
        if (el) page().scrollTop += topOf(el) - place.offset;
        return !!el;
    };
    /** 从头看起。筛选标签还在眼前时画面不动，免得指针底下换了东西 */
    const start = (group: boolean) => {
        const filters = page().querySelector(".lib-filters");
        if (group || !filters || topOf(filters) < TOOLBAR) page().scrollTop = 0;
    };

    onMount(() => {
        let idle: number | undefined;
        const later = () => {
            window.clearTimeout(idle);
            idle = window.setTimeout(store, SETTLE);
        };
        const root = page();
        root.addEventListener("scroll", later, { passive: true });
        // 窗口变窄变宽，每行放得下的篇数跟着变
        const watch = new ResizeObserver(restore);
        watch.observe(root);
        onCleanup(() => {
            window.clearTimeout(idle);
            root.removeEventListener("scroll", later);
            watch.disconnect();
            store();
        });
    });
    createEffect(
        on([sheet, () => taskStore.state.loaded], ([now, ready], before) => {
            if (!ready) return;
            const was = before?.[0];
            // 搜一个词总是从第一个结果看起，读完一篇回来才接着往下看
            if (was && now.query && now.query !== was.query)
                places.delete(now.key);
            queueMicrotask(() => restore() || start(now.group !== was?.group));
        }),
    );
    createEffect(
        on([layout.get, size.get], () => queueMicrotask(restore), {
            defer: true,
        }),
    );
    // 再点一次侧栏里的当前位置就回到顶部
    let last = "";
    createEffect(
        on(navSeq, (seq) => {
            const now = route().page === "tasks" ? hrefOf(route()) : "";
            if (now && now === last && !desk.wrote(seq))
                page().scrollTo({ top: 0, behavior: "smooth" });
            last = now;
        }),
    );
}
