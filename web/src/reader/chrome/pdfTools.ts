// PDF 的几样工具。抽屉一次开一个，里面是正在看的那一栏；批注是一个总开关，
// 看得见的每一栏一起进退，后来才挂上的也跟上。

import { createEffect, createSignal } from "solid-js";
import type { DocId } from "../logic/alignment";
import { annotFileName } from "../logic/paneUtils";
import type { PaneHandle } from "../pdf/pdfAnchors";
import type { ReaderStore } from "../state/readerStore";

export type Drawer = "thumbs" | "outline" | "bookmarks" | "attachments";

const SIDES = ["original", "translated"] as const;

/** 须在组件内调用 */
export function createPdfTools(store: ReaderStore) {
    const [drawer, setDrawer] = createSignal<Drawer>();
    const [annotating, setAnnotating] = createSignal(false);
    let panel: HTMLElement | undefined;

    const paneOf = (side: DocId): PaneHandle | undefined => {
        const pane = store.handles()[side];
        return pane && "session" in pane ? pane : undefined;
    };
    const visible = () =>
        store.hasPaper() && store.isPdf() && SIDES.some(store.paneVisible);
    const closeDrawer = () => setDrawer(undefined);
    /** 窄窗口里抽屉盖在页面上，用完就该让开；宽窗口里它是固定的一栏 */
    const floating = () =>
        !!panel?.isConnected && getComputedStyle(panel).position === "absolute";

    createEffect(() => {
        for (const side of SIDES)
            paneOf(side)?.annotate(annotating() && store.paneVisible(side));
    });

    return {
        /** 眼前是分页的 PDF，用得上这些工具 */
        visible,
        /** 正在看的那一栏 */
        pane: () => paneOf(store.active()),
        drawer,
        drawerRef: (el: HTMLElement) => (panel = el),
        toggleDrawer: (next: Drawer) =>
            setDrawer((now) => (now === next ? undefined : next)),
        closeDrawer,
        /** 点了别处，或者已经跳到要去的那一页 */
        yieldDrawer: () => floating() && closeDrawer(),
        annotating,
        toggleAnnotating: () => setAnnotating((on) => !on),
        /** 画过批注的几份，批注只留在这个窗口里，要下载才带得走 */
        annotated: () =>
            SIDES.filter((side) => paneOf(side)?.session?.hasAnnot()),
        saveAnnotated: (side: DocId) =>
            void paneOf(side)?.session?.saveAnnotated(
                annotFileName(store.taskId(), side),
            ),
        /** 按 Esc 先退出批注，再收起盖在页面上的抽屉 */
        canLeave: () => visible() && (annotating() || floating()),
        leave: () => (annotating() ? setAnnotating(false) : closeDrawer()),
    };
}

export type PdfTools = ReturnType<typeof createPdfTools>;
