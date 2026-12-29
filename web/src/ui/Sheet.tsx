// Sheet —— 从卡片长出来的大面板：故事页、论文速览与画像都用它。
// 原生 <dialog> 负责焦点圈定与 Esc；打开时从 origin 的位置放大，关闭时缩回去。

import { createEffect, onCleanup, onMount, Show, type JSX } from "solid-js";
import { Portal } from "solid-js/web";
import Icon from "../components/Icon";
import { flyFrom, flyInto, play, SMOOTH, SNAPPY } from "../motion/spring";
import { ui } from "./strings";

export interface SheetProps {
    open: boolean;
    onClose(): void;
    label: string;
    /** 触发它的元素；给出后以它的位置为起点展开 */
    origin?: () => Element | null | undefined;
    /** page 用于长文，card 用于速览，panel 贴在右侧 */
    size?: "page" | "card" | "panel";
    class?: string;
    /** 交出带动画的关闭，供按键或面板里的按钮使用 */
    closer?(close: () => void): void;
    children: JSX.Element;
}

/** 下拉超过这个距离松手即关闭 */
const DISMISS_PULL = 96;

/** 还看得见的来处才值得缩回去；滚走或撤下的只淡出 */
function homeOf(origin: Element | null | undefined): DOMRect | undefined {
    const box = origin?.isConnected
        ? origin.getBoundingClientRect()
        : undefined;
    return box?.width && box.bottom > 0 && box.top < innerHeight
        ? box
        : undefined;
}

function SheetBody(props: SheetProps) {
    let dialog!: HTMLDialogElement;
    let scroller!: HTMLDivElement;
    let pull = 0;
    let settle: number | undefined;
    let closing = false;
    const before = document.activeElement as HTMLElement | null;

    onMount(() => {
        if (typeof dialog.showModal === "function") dialog.showModal();
        else dialog.setAttribute("open", "");
        // 内容没有指定焦点时放在正文上：方向键能滚动，关闭键也不会先亮起一圈
        if (!scroller.contains(document.activeElement))
            scroller.focus({ preventScroll: true });
        const from = props.origin?.()?.getBoundingClientRect();
        play(dialog, [{ opacity: 0 }, { opacity: 1 }], {
            duration: 140,
            easing: "ease-out",
        });
        if (props.size === "panel")
            play(dialog, [
                { transform: "translateX(48px)" },
                { transform: "none" },
            ]);
        else if (from) flyFrom(dialog, from, SMOOTH);
        else
            play(
                dialog,
                [
                    { transform: "translateY(24px) scale(0.98)" },
                    { transform: "none" },
                ],
                SNAPPY,
            );
    });
    onCleanup(() => {
        window.clearTimeout(settle);
        if (dialog.open) dialog.close?.();
        before?.focus?.({ preventScroll: true });
    });

    const close = async () => {
        if (closing) return;
        closing = true;
        const home =
            props.size === "panel" ? undefined : homeOf(props.origin?.());
        const leave =
            (home && flyInto(dialog, home)) ||
            play(
                dialog,
                [
                    { opacity: 1 },
                    { opacity: 0, transform: "translateY(12px) scale(0.985)" },
                ],
                { duration: 160, easing: "ease-in" },
                { fill: "forwards" },
            );
        await leave?.finished.catch(() => {});
        props.onClose();
    };
    props.closer?.(() => void close());

    /** 已在顶部时继续下拉，面板跟手下移；松手后关闭或弹回 */
    const onWheel = (e: WheelEvent) => {
        if (props.size === "panel" || scroller.scrollTop > 0) return;
        if (e.deltaY >= 0 && pull === 0) return;
        pull = Math.max(0, pull - e.deltaY * 0.4);
        dialog.style.transform = `translateY(${pull}px) scale(${1 - pull / 2400})`;
        window.clearTimeout(settle);
        settle = window.setTimeout(() => {
            const distance = pull;
            pull = 0;
            dialog.style.transform = "";
            if (distance > DISMISS_PULL) void close();
            else
                play(
                    dialog,
                    [
                        { transform: `translateY(${distance}px)` },
                        { transform: "none" },
                    ],
                    SNAPPY,
                );
        }, 90);
    };

    return (
        <Portal>
            <dialog
                ref={(el) => (dialog = el)}
                class={`ui-sheet ui-sheet-${props.size ?? "card"} ${props.class ?? ""}`}
                aria-label={props.label}
                onCancel={(e) => {
                    e.preventDefault();
                    void close();
                }}
                onPointerDown={(e) => {
                    if (e.target === dialog) void close();
                }}
            >
                <button
                    type="button"
                    class="ui-sheet-close"
                    aria-label={ui.close}
                    onClick={() => void close()}
                >
                    <Icon name="close" size={15} />
                </button>
                <div
                    ref={(el) => (scroller = el)}
                    class="ui-sheet-scroll"
                    onWheel={onWheel}
                    tabindex="-1"
                >
                    {props.children}
                </div>
            </dialog>
        </Portal>
    );
}

export default function Sheet(props: SheetProps) {
    return (
        <Show when={props.open}>
            <SheetBody {...props} />
        </Show>
    );
}

/** 打开面板时锁住底层滚动位置，供全屏画布等需要停下来的页面使用 */
export function whileOpen(open: () => boolean, pause: () => () => void) {
    createEffect(() => {
        if (open()) onCleanup(pause());
    });
}
