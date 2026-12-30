// 从 PDF 里复制的文字：去掉断行和连字符，中文之间不留空格。按 ⇧⌘C 时原样给出。

import { copyText } from "../../blocks/capture";
import { matches } from "../../ui/commands";
import { composing, overlayOpen } from "../../ui/keys";
import { cleanPdfCopyText } from "../logic/cleanCopyText";

const editable = (el: Element | null): boolean =>
    !!el &&
    (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) ||
        (el as HTMLElement).isContentEditable === true);

/**
 * PDF.js 的文字层自己处理 copy 并且不再往外传，只能抢在捕获阶段先写好剪贴板。返回撤下的办法。
 */
export function cleanCopies(
    container: HTMLElement,
    normalize: (raw: string) => string,
): () => void {
    const doc = container.ownerDocument;
    const win = doc.defaultView;
    // copy 事件上没有修饰键，要自己记着
    let raw = false;
    const onKey = (e: KeyboardEvent) => {
        raw = e.shiftKey;
    };
    const onBlur = () => {
        raw = false;
    };

    /** 在这份 PDF 里选中的字；光标在输入框里，或者选到了外面，都不算 */
    const selected = (): string => {
        const sel = doc.getSelection();
        if (!sel || sel.isCollapsed || editable(doc.activeElement)) return "";
        for (let i = 0; i < sel.rangeCount; i++) {
            const { commonAncestorContainer } = sel.getRangeAt(i);
            if (!container.contains(commonAncestorContainer)) return "";
        }
        return sel.toString();
    };

    const onCopy = (e: ClipboardEvent) => {
        if (raw || !e.clipboardData) return;
        const target = e.target as Node | null;
        const el =
            target instanceof Element
                ? target
                : (target?.parentElement ?? null);
        if (editable(el)) return;
        const text = selected();
        if (!text) return;
        e.clipboardData.setData(
            "text/plain",
            cleanPdfCopyText(normalize(text)),
        );
        e.preventDefault();
        e.stopImmediatePropagation();
    };

    // 浏览器不把 ⇧⌘C 当作复制，没有 copy 事件，得自己写进剪贴板。没选着 PDF 里的字时，
    // 这个键还是论文的「复制 arXiv 链接」
    const onRawCopy = (e: KeyboardEvent) => {
        if (!matches(e, "⇧⌘C") && !matches(e, "⌃⇧C")) return;
        if (composing(e) || overlayOpen()) return;
        const text = selected();
        if (!text) return;
        e.preventDefault();
        if (!e.repeat) void copyText(normalize(text));
    };

    win?.addEventListener("keydown", onKey, true);
    win?.addEventListener("keyup", onKey, true);
    win?.addEventListener("blur", onBlur);
    doc.addEventListener("keydown", onRawCopy, true);
    container.addEventListener("copy", onCopy, true);
    return () => {
        win?.removeEventListener("keydown", onKey, true);
        win?.removeEventListener("keyup", onKey, true);
        win?.removeEventListener("blur", onBlur);
        doc.removeEventListener("keydown", onRawCopy, true);
        container.removeEventListener("copy", onCopy, true);
    };
}
