// PDF 的几样工具。抽屉一次开一个，里面是正在看的那一栏；批注是一个总开关，
// 看得见的每一栏一起进退，后来才挂上的也跟上。

import { createEffect, createSignal, onCleanup } from "solid-js";
import type { Highlight } from "../../api/client";
import { t } from "../../i18n";
import { toast } from "../../stores/toastStore";
import type { DocId } from "../logic/alignment";
import { annotFileName } from "../logic/paneUtils";
import type { PaneHandle } from "../pdf/pdfAnchors";
import type { HighlightShelf } from "../pdf/pdfHighlights";
import { sayLost } from "../state/highlights";
import type { ReaderStore } from "../state/readerStore";

export type Drawer = "thumbs" | "outline" | "bookmarks" | "attachments";

const SIDES = ["original", "translated"] as const;

/** 须在组件内调用 */
export function createPdfTools(store: ReaderStore) {
    const [drawer, setDrawer] = createSignal<Drawer>();
    const [annotating, setAnnotating] = createSignal(false);
    /** 存着的高亮，是从哪一篇读来的 */
    const [stored, setStored] = createSignal<{
        shelf: HighlightShelf;
        marks: Highlight[];
    }>();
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

    // ---------- 带批注的 PDF ----------
    const versionOf = (side: DocId) => store.info()?.documents[side]?.version;
    /** 这一栏打开着的那份 PDF；没露出来过的栏还没有 */
    const opened = (side: DocId) => {
        const session = paneOf(side)?.session;
        return session?.document() ? session : undefined;
    };
    createEffect(() => {
        if (!store.isPdf() || !store.shouldLoadSecondary()) return;
        if (SIDES.every(paneOf)) return;
        const shelf = store.highlights();
        let current = true;
        onCleanup(() => (current = false));
        void shelf.read().then(
            (marks) => current && setStored({ shelf, marks }),
            () => undefined,
        );
    });
    const hasStored = (side: DocId) => {
        const version = versionOf(side);
        const from = stored();
        return (
            !!version &&
            from?.shelf === store.highlights() &&
            from.marks.some(
                (mark) => mark.side === side && mark.lost !== version,
            )
        );
    };
    const saveUnopened = async (side: DocId, filename: string) => {
        const version = versionOf(side);
        if (!version) return;
        try {
            const { saveAnnotatedCopy } = await import("../pdf/annotatedCopy");
            await saveAnnotatedCopy({
                url: store.docUrl(side),
                side,
                version,
                shelf: store.highlights(),
                filename,
                onLost: sayLost,
            });
        } catch (error) {
            const why = error instanceof Error ? error.message : String(error);
            toast.err(t.pane.pdfError + why);
        }
    };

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
        /** 标过高亮的几份 */
        annotated: () =>
            SIDES.filter((side) => opened(side)?.hasAnnot() ?? hasStored(side)),
        saveAnnotated(side: DocId) {
            const filename = annotFileName(store.taskId(), side);
            const session = opened(side);
            if (session) void session.saveAnnotated(filename);
            else void saveUnopened(side, filename);
        },
        /** 按 Esc 先退出批注，再收起盖在页面上的抽屉 */
        canLeave: () => visible() && (annotating() || floating()),
        leave: () => (annotating() ? setAnnotating(false) : closeDrawer()),
    };
}

export type PdfTools = ReturnType<typeof createPdfTools>;
