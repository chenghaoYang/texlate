// 查找条的开关：带着什么字打开、关上以后焦点回到哪里。左右两栏共用 chrome/Finder.tsx 画的
// 那一条，重排页自己带一条，这里只替它转达。

import { createEffect, createSignal, on } from "solid-js";
import {
    setPdfFindScrollSuppressed,
    type FindQuerySeed,
} from "../panes/FindBar";
import type { ReaderStore } from "../state/readerStore";
import { isPaged } from "../state/views";

/** 须在组件内调用 */
export function createFinding(store: ReaderStore) {
    const [open, setOpen] = createSignal(false);
    const [seed, setSeed] = createSignal<FindQuerySeed | null>(null);
    let times = 0;
    let input: HTMLInputElement | undefined;
    let cameFrom: HTMLElement | null = null;

    const paged = () => isPaged(store.mode());
    const reflow = () =>
        store.mode() === "reading" ? store.reading() : undefined;
    /** 精读页是普通网页，交给浏览器自己找 */
    const can = () => paged() || !!reflow();

    const show = (query?: string) => {
        if (!can()) return;
        // 两种语言一起找，要用译文的对照文件
        store.setWantSecondary(true);
        const page = reflow();
        if (page) return page.openFind(query);
        const at = document.activeElement;
        if (at instanceof HTMLElement && !at.closest(".findbar")) cameFrom = at;
        if (query != null) setSeed({ text: query, seq: ++times });
        setOpen(true);
        queueMicrotask(() => {
            input?.focus();
            if (query != null || input?.value) input?.select();
        });
    };

    const shut = () => {
        setOpen(false);
        for (const side of ["original", "translated"] as const) {
            const pane = store.handles()[side];
            if (!pane || !("session" in pane) || !pane.session) continue;
            pane.session.eventBus.dispatch("findbarclose", {});
            setPdfFindScrollSuppressed(pane.session.findController, false);
        }
    };

    const close = () => {
        reflow()?.escClose("find");
        if (!open()) return;
        shut();
        const back = cameFrom;
        cameFrom = null;
        if (back?.isConnected && back !== document.body) {
            back.focus();
            return;
        }
        try {
            store.handles()[store.active()]?.el?.focus();
        } catch {
            /* 这一栏刚被撤下 */
        }
    };

    // 换去别的视图时跟着收起，焦点留给那一页
    createEffect(on(paged, (now) => !now && open() && shut()));

    return {
        can,
        /** 左右两栏的那一条开着 */
        open,
        /** 眼前有一条开着，哪一条都算 */
        showing: () => open() || !!reflow()?.escOpen("find"),
        seed,
        show,
        close,
        inputRef: (el: HTMLInputElement) => {
            input = el;
        },
    };
}
