// Dialog —— 对话框与确认框：居中的一张纸，底下的页面变暗。Esc 等于取消；正在做不能中断的
// 事时不关，正在填的表单点外面也不关，免得手一滑丢了刚写的。

import {
    createEffect,
    createMemo,
    createSignal,
    on,
    onMount,
    Show,
    type JSX,
} from "solid-js";
import { Portal } from "solid-js/web";
import { t } from "../i18n";
import { halt, play, SNAPPY } from "../motion/spring";
import "../styles/dialog.css";
import { holdModal } from "../ui/modal";

export interface DialogProps {
    open: boolean;
    onClose(): void;
    /** 正在做不能中断的事 */
    busy?: boolean;
    /** 里面是正在填的表单，只能用按钮或 Esc 关 */
    form?: boolean;
    role?: "dialog" | "alertdialog";
    ariaLabel: string;
    class?: string;
    /** 打开后焦点放在哪里；不给就由浏览器定 */
    first?(): HTMLElement | undefined;
    children: JSX.Element;
}

/** 关上的那一刻内容往往已经清空，退场时仍画最后的样子 */
export const lingering = <T,>(value: () => T | undefined) =>
    createMemo<T | undefined>((last) => value() ?? last);

function Body(props: DialogProps & { gone(): void }) {
    let dialog!: HTMLDialogElement;
    let pressedOutside = false;

    holdModal(
        () => dialog,
        () => props.first?.(),
    );
    onMount(() => {
        play(
            dialog,
            [
                { opacity: 0, transform: "translateY(12px) scale(0.97)" },
                { opacity: 1, transform: "none" },
            ],
            SNAPPY,
        );
    });

    const leave = async () => {
        dialog.dataset.leaving = "";
        const fade = play(
            dialog,
            [
                { opacity: 1, transform: "none" },
                { opacity: 0, transform: "scale(0.985)" },
            ],
            { duration: 130, easing: "ease-in" },
            { fill: "forwards" },
        );
        await fade?.finished.catch(() => {});
        if (!props.open) props.gone();
    };
    createEffect(
        on(
            () => props.open,
            (open) => {
                if (!open) void leave();
                else if (dialog.dataset.leaving !== undefined) {
                    // 退场到一半又打开了
                    delete dialog.dataset.leaving;
                    halt(dialog);
                }
            },
        ),
    );
    const close = () => {
        if (!props.busy && props.open) props.onClose();
    };

    return (
        <Portal>
            <dialog
                ref={(el) => (dialog = el)}
                class={`tx-dialog ${props.class ?? ""}`}
                role={props.role}
                aria-modal="true"
                aria-label={props.ariaLabel}
                onCancel={(e) => {
                    e.preventDefault();
                    close();
                }}
                onPointerDown={(e) => {
                    pressedOutside = e.target === dialog;
                }}
                onClick={(e) => {
                    // 在里面选字、拖到外面才松手的不算
                    const outside = pressedOutside && e.target === dialog;
                    pressedOutside = false;
                    if (outside && !props.form) close();
                }}
            >
                {props.children}
            </dialog>
        </Portal>
    );
}

export default function Dialog(props: DialogProps) {
    const [shown, setShown] = createSignal(false);
    createEffect(() => {
        if (props.open) setShown(true);
    });
    return (
        <Show when={props.open || shown()}>
            <Body {...props} gone={() => setShown(false)} />
        </Show>
    );
}

export interface ConfirmDialogProps {
    open: boolean;
    title: string;
    description: string;
    confirmLabel: string;
    cancelLabel?: string;
    danger?: boolean;
    busy?: boolean;
    /** 没有做成的原因，写在按钮上面 */
    error?: string;
    onConfirm(): void;
    onCancel(): void;
}

export function ConfirmDialog(props: ConfirmDialogProps) {
    let cancel: HTMLButtonElement | undefined;
    const text = lingering(() =>
        props.open
            ? { title: props.title, description: props.description }
            : undefined,
    );
    return (
        <Dialog
            open={props.open}
            onClose={props.onCancel}
            busy={props.busy}
            role="alertdialog"
            ariaLabel={text()?.title ?? ""}
            class="tx-confirm"
            first={() => cancel}
        >
            <h3 class="tx-confirm-title">{text()?.title}</h3>
            <p class="tx-confirm-desc">{text()?.description}</p>
            <Show when={props.error}>
                <p class="tx-confirm-error" role="alert">
                    {props.error}
                </p>
            </Show>
            <div class="tx-dialog-foot">
                <button
                    type="button"
                    class="btn-ghost"
                    ref={(el) => (cancel = el)}
                    aria-disabled={props.busy}
                    onClick={() => props.busy || props.onCancel()}
                >
                    {props.cancelLabel ?? t.home.cancel}
                </button>
                <button
                    type="button"
                    class="btn-primary"
                    classList={{ "btn-danger": props.danger }}
                    aria-disabled={props.busy}
                    onClick={() => props.busy || props.onConfirm()}
                >
                    {props.confirmLabel}
                </button>
            </div>
        </Dialog>
    );
}
