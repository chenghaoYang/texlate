// 从 PDF 里复制的文字：去掉断行和连字符，中文之间不留空格。按住 Shift 复制时原样给出。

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

    const onCopy = (e: ClipboardEvent) => {
        if (raw || !e.clipboardData) return;
        const target = e.target as Node | null;
        const el =
            target instanceof Element
                ? target
                : (target?.parentElement ?? null);
        if (editable(doc.activeElement) || editable(el)) return;
        const sel = doc.getSelection();
        if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
        for (let i = 0; i < sel.rangeCount; i++) {
            const { commonAncestorContainer } = sel.getRangeAt(i);
            if (!container.contains(commonAncestorContainer)) return;
        }
        const text = sel.toString();
        if (!text) return;
        e.clipboardData.setData(
            "text/plain",
            cleanPdfCopyText(normalize(text)),
        );
        e.preventDefault();
        e.stopImmediatePropagation();
    };

    win?.addEventListener("keydown", onKey, true);
    win?.addEventListener("keyup", onKey, true);
    win?.addEventListener("blur", onBlur);
    container.addEventListener("copy", onCopy, true);
    return () => {
        win?.removeEventListener("keydown", onKey, true);
        win?.removeEventListener("keyup", onKey, true);
        win?.removeEventListener("blur", onBlur);
        container.removeEventListener("copy", onCopy, true);
    };
}
