// keymap + EscStack —— 阅读器里要看场合的键：C 与 L 看选中了什么，退格与 ⌥← 看有没有跳转过，
// Esc 看开着哪一层。换视图、翻页、缩放这些随时可用的键登记在命令表里，见 pageCommands.ts。
// 所有浮层（editor > cite > find > menu > info > sel > sent）都经这一个 EscStack 逐层收起。

import { composing, isSingle, overlayOpen, singleKeys } from "../../ui/keys";
import { collapseSelection, hasLiveSelection } from "./hitContext";

// ---------------------------------------------------------------- EscStack

export const ESC_ORDER = [
    "editor",
    "cite",
    "find",
    "menu",
    "info",
    "sel",
    "sent",
] as const;
export type EscLayer = (typeof ESC_ORDER)[number];

export interface EscHandler {
    isOpen?(): boolean;
    close?(): void;
    passive?: boolean;
}

interface Entry extends EscHandler {
    flag?: { open: boolean };
}

export interface EscCollapse {
    layer: EscLayer;
    consumed: boolean;
}

export class EscStack {
    private entries = new Map<EscLayer, Entry>();

    push(layer: EscLayer, h: Omit<EscHandler, "isOpen"> = {}): () => void {
        const flag = { open: true };
        this.entries.set(layer, {
            ...h,
            flag,
            isOpen: () => flag.open,
        });
        return () => this.pop(layer);
    }

    bind(layer: EscLayer, h: EscHandler): () => void {
        this.entries.set(layer, h);
        return () => this.pop(layer);
    }

    pop(layer: EscLayer): boolean {
        return this.entries.delete(layer);
    }

    isOpen(layer: EscLayer): boolean {
        const en = this.entries.get(layer);
        return !!en && (en.isOpen?.() ?? false);
    }

    top(): EscLayer | null {
        for (const layer of ESC_ORDER) if (this.isOpen(layer)) return layer;
        return null;
    }

    openLayers(): EscLayer[] {
        return ESC_ORDER.filter((l) => this.isOpen(l));
    }

    collapseTop(): EscCollapse | null {
        for (const layer of ESC_ORDER) {
            const en = this.entries.get(layer);
            if (!en) continue;
            if (!(en.isOpen?.() ?? false)) continue;
            if (en.passive) return { layer, consumed: false };
            if (en.flag) en.flag.open = false;
            en.close?.();
            return { layer, consumed: true };
        }
        return null;
    }
}

// ---------------------------------------------------------------- Keymap

const INPUT_RE = /^(INPUT|TEXTAREA|SELECT)$/;

const inInput = (t: EventTarget | null): boolean => {
    const el = t as Element | null;
    return (
        !!el &&
        (INPUT_RE.test(el.tagName) ||
            (el as HTMLElement).isContentEditable === true)
    );
};

export interface KeymapHooks {
    act?(kind: string, detail?: unknown): void;
    isOpen?(layer: string): boolean;
    close?(layer: string): void;
    inFindbar?(target: EventTarget | null): boolean;
    hasSelection?(): boolean;
    onCite?(target: EventTarget | null): boolean;
    pdfjs?(): { armed?: boolean; selected?: boolean };
    timing?(ms: number): void;
}

export interface KeymapOpts {
    doc?: Document;
    stack?: EscStack;
}

export interface ReaderKeys {
    onKey(e: KeyboardEvent): void;
    stack: EscStack;
    dispose(): void;
}

export function ctxName(t: EventTarget | null): string {
    const el = t as Element | null;
    if (!el || el.nodeType !== 1) return "body";
    const doc = el.ownerDocument;
    if (el === doc?.body || el === doc?.documentElement) return "body";
    const he = el as HTMLElement;
    if (he.closest?.(".findbar"))
        return (he as HTMLInputElement).type === "checkbox"
            ? "fbCheck"
            : he.tagName === "INPUT"
              ? "fbInput"
              : "fbBtn";
    if (he.closest?.(".cite-card")) return "cardBtn";
    if (he.closest?.(".docinfo")) return "infoOv";
    if (he.isContentEditable) return "ce";
    if (he.tagName === "TEXTAREA") return "ta";
    if (he.tagName === "SELECT") return "sel";
    if (he.tagName === "INPUT") return "input";
    if (he.closest?.("a[href^='#bib.'], a.cite-ref")) return "citeA";
    if (he.tagName === "A") return "link";
    if (he.tagName === "BUTTON") return "btn";
    if (he.closest?.(".pane")) return "viewer";
    return he.className ? String(he.className).split(" ")[0]! : he.tagName;
}

export function attachReaderKeys(
    hooks: KeymapHooks = {},
    opts: KeymapOpts = {},
): ReaderKeys {
    const doc = opts.doc ?? document;
    const inFindbar =
        hooks.inFindbar ??
        ((t: EventTarget | null) =>
            !!(t as Element | null)?.closest?.(".findbar"));
    const hasSelection = hooks.hasSelection ?? (() => hasLiveSelection(doc));
    const onCite =
        hooks.onCite ??
        ((t: EventTarget | null) =>
            !!(t as Element | null)?.closest?.(
                "a[href^='#bib.'], a.cite-ref, .ltx_cite",
            ));
    const pdfjs = hooks.pdfjs ?? (() => ({ armed: false, selected: false }));

    const stack = opts.stack ?? new EscStack();
    if (!opts.stack) {
        stack.bind("editor", {
            isOpen: () => !!pdfjs().selected,
            passive: true,
        });
        for (const layer of ["cite", "find", "menu", "info"] as const)
            stack.bind(layer, {
                isOpen: () => hooks.isOpen?.(layer) ?? false,
                close: () => hooks.close?.(layer),
            });
        stack.bind("sel", {
            isOpen: () => hasSelection(),
            close: () => {
                if (hooks.close) hooks.close("sel");
                else collapseSelection(doc);
            },
        });
    }

    const onKey = (e: KeyboardEvent): void => {
        const t0 = performance.now();
        const ctx = ctxName(e.target);
        const done = (action: string) =>
            hooks.act?.("dispatch", {
                key: e.key,
                ctx,
                action,
                ms: performance.now() - t0,
            });
        const pass = () =>
            hooks.act?.("dispatch", {
                key: e.key,
                ctx,
                action: "pass",
                ms: performance.now() - t0,
            });

        // 1. 输入法组字，或者有面板、菜单盖在上面
        if (composing(e) || overlayOpen()) {
            pass();
            return;
        }
        // 2. 没有 ⌘ 键的系统上用 Ctrl+F 查找；⌘F 在命令表里
        if (e.ctrlKey && e.key.toLowerCase() === "f") {
            e.preventDefault();
            done("ui:find");
            return;
        }
        // 3. 输入控件（.findbar 内 Esc 放行入统一 EscStack，按 editor > cite > find 塌层）
        if (inInput(e.target) && !(e.key === "Escape" && inFindbar(e.target))) {
            pass();
            return;
        }
        // 4. Esc 层栈：一次恰好塌一层
        if (e.key === "Escape") {
            const col = stack.collapseTop();
            if (!col) {
                pass();
                return;
            }
            if (!col.consumed) {
                done(`esc:${col.layer}`);
                return;
            }
            e.preventDefault();
            e.stopImmediatePropagation();
            done(`esc:${col.layer}`);
            return;
        }
        // 5. Alt+←→
        if (e.altKey && !e.ctrlKey && !e.metaKey) {
            if (e.key === "ArrowLeft") {
                e.preventDefault();
                done("nav:back");
                return;
            }
            if (e.key === "ArrowRight") {
                e.preventDefault();
                done("nav:fwd");
                return;
            }
            pass();
            return;
        }
        // 6. 带其他修饰键的，以及按住不放的，都不归这里
        if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) {
            pass();
            return;
        }
        // 7. pdf.js 编辑器选中态占有 Backspace/Delete
        if (pdfjs().selected && (e.key === "Backspace" || e.key === "Delete")) {
            done("pdfjs:own");
            return;
        }
        // 8. 设置里关掉了单字母快捷键
        if (singleKeys.get() === "off" && isSingle(e.key)) {
            pass();
            return;
        }
        switch (e.key) {
            case "l":
            case "L":
                done(hasSelection() ? "sel:lookup" : "noop:sel");
                return;
            case "c":
            case "C":
                if (hasSelection()) {
                    done("sel:copy");
                    return;
                }
                if (onCite(e.target)) {
                    done("cite:open");
                    return;
                }
                done("noop:sel");
                return;
            case "Backspace":
                e.preventDefault();
                done("nav:back");
                return;
            default:
                pass();
        }
    };

    doc.addEventListener("keydown", onKey);
    return {
        onKey,
        stack,
        dispose: () => doc.removeEventListener("keydown", onKey),
    };
}
