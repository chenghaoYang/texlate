// Popover —— 贴着触发元素的小面板。浏览器的 popover 属性负责置顶、
// 点外部关闭与 Esc；这里只管定位、翻转和进入动画。

import { createEffect, on, onCleanup, Show, type JSX } from "solid-js";
import { play, SNAPPY } from "../motion/spring";
import { composing } from "./keys";
import { topLayer } from "./modal";
import Raised from "./Raised";

export interface PopoverProps {
    open: boolean;
    onClose(): void;
    anchor: () => Element | null | undefined;
    label: string;
    side?: "bottom" | "top" | "right";
    class?: string;
    children: JSX.Element;
}

const GAP = 8;
const EDGE = 12;

/** 首选一侧放不下时翻到对侧，最后夹在窗口内 */
export function place(
    anchor: DOMRect,
    size: { width: number; height: number },
    view: { width: number; height: number },
    side: "bottom" | "top" | "right" = "bottom",
): { left: number; top: number; side: "bottom" | "top" | "right" } {
    let used = side;
    if (side === "bottom" && anchor.bottom + GAP + size.height > view.height)
        used = anchor.top - GAP - size.height >= 0 ? "top" : "bottom";
    if (side === "top" && anchor.top - GAP - size.height < 0) used = "bottom";
    const middle = anchor.left + anchor.width / 2 - size.width / 2;
    let left = used === "right" ? anchor.right + GAP : middle;
    if (used === "right" && left + size.width + EDGE > view.width)
        left = anchor.left - GAP - size.width;
    const top =
        used === "right"
            ? anchor.top
            : used === "top"
              ? anchor.top - GAP - size.height
              : anchor.bottom + GAP;
    const clamp = (v: number, max: number) =>
        Math.max(EDGE, Math.min(v, Math.max(EDGE, max - EDGE)));
    return {
        left: clamp(left, view.width - size.width),
        top: clamp(top, view.height - size.height),
        side: used,
    };
}

function PopoverBody(props: PopoverProps) {
    let panel!: HTMLDivElement;
    const settle = () => {
        const anchor = props.anchor()?.getBoundingClientRect();
        if (!anchor) return;
        const at = place(
            anchor,
            { width: panel.offsetWidth, height: panel.offsetHeight },
            { width: innerWidth, height: innerHeight },
            props.side,
        );
        panel.style.left = `${at.left}px`;
        panel.style.top = `${at.top}px`;
        panel.dataset.side = at.side;
    };
    createEffect(() => {
        panel.showPopover?.();
        settle();
        play(
            panel,
            [
                { opacity: 0, transform: "scale(0.96)" },
                { opacity: 1, transform: "none" },
            ],
            SNAPPY,
        );
        const watch = new ResizeObserver(settle);
        watch.observe(panel);
        // 画在对话框里时，点暗处和按 Esc 都只收这个小面板。点暗处由浏览器收起它，那一下
        // 不再传给对话框；Esc 自己收，交给 WebKit 的话对话框会一起关掉。听的是 document：
        // 里面的输入框常把按键拦在这里，到不了 window
        const press = (e: Event) => {
            if (e.target instanceof HTMLDialogElement) e.stopPropagation();
        };
        const escape = (e: KeyboardEvent) => {
            if (e.key !== "Escape" || e.defaultPrevented || composing(e))
                return;
            if (!panel.closest("dialog")) return;
            e.preventDefault();
            panel.hidePopover();
        };
        window.addEventListener("resize", settle);
        window.addEventListener("scroll", settle, true);
        window.addEventListener("pointerdown", press, true);
        document.addEventListener("keydown", escape);
        onCleanup(() => {
            watch.disconnect();
            window.removeEventListener("resize", settle);
            window.removeEventListener("scroll", settle, true);
            window.removeEventListener("pointerdown", press, true);
            document.removeEventListener("keydown", escape);
        });
    });
    // 开着时又打开或关掉了对话框，它已经不属于眼前这一层
    createEffect(on(topLayer, () => props.onClose(), { defer: true }));
    return (
        <Raised>
            <div
                ref={(el) => (panel = el)}
                popover="auto"
                role="dialog"
                aria-label={props.label}
                class={`ui-popover ${props.class ?? ""}`}
                on:toggle={(e: Event) => {
                    if ((e as ToggleEvent).newState === "closed")
                        props.onClose();
                }}
            >
                {props.children}
            </div>
        </Raised>
    );
}

export default function Popover(props: PopoverProps) {
    return (
        <Show when={props.open}>
            <PopoverBody {...props} />
        </Show>
    );
}
