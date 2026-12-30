// 一篇论文有哪几个视图能看。工具栏的分段、数字键、打开时停在哪一个都从这里来：
// 没有内容的视图不出现，不会点进去是空页。

import type { ReaderInfo, TaskKind } from "../../api/client";
import { preference } from "../../theme/preferences";

/** 先后就是工具栏与数字键的先后；reading 是重排，insight 是精读 */
const MODES = [
    "original",
    "translated",
    "split",
    "reading",
    "insight",
] as const;
export type Mode = (typeof MODES)[number];

/** 照原件分页，能缩放和查找；重排与精读是一整张纸 */
export const isPaged = (mode: Mode): boolean =>
    mode !== "reading" && mode !== "insight";

/** 没有原文 PDF 的几种来源，助手读不了 */
const NO_PDF: ReadonlySet<TaskKind> = new Set(["docx", "epub", "arxiv_html"]);

/** 还在翻译时：「译文」里是进度，另外能去精读 */
export const viewsBefore = (kind: TaskKind, server: boolean): Mode[] =>
    server || NO_PDF.has(kind) ? [] : ["translated", "insight"];

/** 译好之后按产物来定；server 是连着别处的服务器，那里没有助手 */
export function viewsOf(info: ReaderInfo, server: boolean): Mode[] {
    // 没有 PDF 时，两栏都直接由译文的段落画出
    const rows = info.view === "html";
    const original = rows || !!info.documents.original;
    const translated = rows || !!info.documents.translated;
    const usable: Record<Mode, boolean> = {
        original,
        translated,
        split: original && translated,
        reading: !!info.reflow,
        insight: !server && info.view === "pdf" && original,
    };
    return MODES.filter((mode) => usable[mode]);
}

/** 窗口窄到只放得下一栏 */
export const narrowWindow = (): boolean =>
    typeof window.matchMedia === "function" &&
    window.matchMedia("(max-width: 640px)").matches;

/** 最近一次选的视图。精读不算：别的论文多半还没写过，只按篇记 */
export const lastView = preference<Mode>("texlate-reader-view", [
    "split",
    "original",
    "translated",
    "reading",
]);

/** 停在哪个视图：这一篇上次用的，没看过的用最近一次选的；没有内容的跳过 */
export function openingView(
    saved: string | undefined,
    views: readonly Mode[],
): Mode {
    const usual: Mode = narrowWindow() ? "translated" : "split";
    const last = lastView.get();
    const usable = (mode: string | undefined): mode is Mode =>
        views.includes(mode as Mode);
    return (
        [saved, last === "split" ? usual : last, usual].find(usable) ??
        views[0] ??
        usual
    );
}
