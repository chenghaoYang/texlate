// 正文里别的论文的 arXiv 链接：指着或点一下，弹出它的卡片，不离开这一页。
// 按着 ⌘、Ctrl 或用中键点，照旧打开 arXiv。

import { createEffect, createSignal, onCleanup } from "solid-js";
import { isArxivHref, isSameArxiv, parseArxivId } from "../../arxivId";
import {
    attachHoverCard,
    type HoverCardCtl,
    type RectLike,
} from "./PopoverCard";

export interface ArxivShown {
    id: string;
    rect: RectLike;
}

/** 须在组件内调用 */
export function createArxivHover(on: {
    panesEl(): HTMLElement | undefined;
    /** 正在读的这一篇 */
    current(): string | null | undefined;
    /** 开着别的卡片。这时只是指着编号，不去顶替它 */
    busy(): boolean;
    /** 要打开了，先收起别的卡片 */
    onOpen(): void;
}) {
    const [card, setCard] = createSignal<ArxivShown | null>(null);
    let ctl: HoverCardCtl | null = null;

    const show = (id: string, link: Element) => {
        on.onOpen();
        const rect = link.getClientRects()[0] ?? link.getBoundingClientRect();
        setCard({ id, rect });
    };

    /** 点的是编号，不是在选字，也没有按着别的键 */
    const plain = (e: MouseEvent, touch: boolean) => {
        const held = e.metaKey || e.ctrlKey || e.shiftKey || e.altKey;
        const selection = document.getSelection();
        return (
            (touch || (e.button === 0 && !held)) &&
            (!selection || selection.isCollapsed)
        );
    };

    createEffect(() => {
        const panes = on.panesEl();
        setCard(null);
        if (!panes) return;
        const hover = attachHoverCard<string>({
            surfaceEl: panes,
            hostEl: panes,
            scrollEl: panes,
            cardSel: ".reader-pop",
            focusableInCardSel: ".reader-pop button, .reader-pop a[href]",
            isOpen: () => card() != null,
            resolve(target, via) {
                if (via === "hover" && on.busy()) return null;
                const link = (target as Element | null)?.closest?.(
                    ".pane a[href]",
                );
                const href = link?.getAttribute("href")?.trim();
                if (!link || !href || !isArxivHref(href)) return null;
                const id = parseArxivId(href);
                if (!id || isSameArxiv(id, on.current())) return null;
                return { key: link, payload: id };
            },
            onOpen(id, link, via) {
                // 等着打开的这一会儿，别的卡片可能已经开了
                if (via !== "hover" || !on.busy()) show(id, link);
            },
            onClose: () => setCard(null),
            onClick(e, touch, hit) {
                if (!hit) return false;
                if (!plain(e, touch)) return true;
                e.preventDefault();
                e.stopPropagation();
                hover.clearTimers();
                hover.markOpened(hit.key);
                show(hit.payload, hit.key);
                return true;
            },
        });
        ctl = hover;
        onCleanup(() => {
            hover.dispose();
            if (ctl === hover) ctl = null;
        });
    });

    return {
        card,
        close: (refocus = false) => {
            if (ctl) ctl.close(refocus);
            else setCard(null);
        },
        enter: () => ctl?.cardEnter(),
        leave: () => ctl?.cardLeave(),
    };
}
