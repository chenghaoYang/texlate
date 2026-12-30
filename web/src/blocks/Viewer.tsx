// 看图：全窗口放大。捏合或滚轮缩放，按住拖动，双击在适应窗口与放大之间切换。

import {
    createEffect,
    createSignal,
    For,
    on,
    onCleanup,
    onMount,
    Show,
    type JSX,
} from "solid-js";
import { Portal } from "solid-js/web";
import type { PaperFigure } from "../api/client";
import Icon from "../components/Icon";
import { flyFrom, play, SMOOTH } from "../motion/spring";
import { takeAfter } from "../ui/figures";
import { s } from "./strings";

type Images = PaperFigure["images"];

interface ViewerProps {
    images: Images;
    /** 正在看第几张；空表示关着 */
    at: number | undefined;
    origin?: Element;
    label: string;
    onClose(): void;
    onTurn(index: number): void;
    children?: JSX.Element;
}

const MAX = 8;

/** Safari 的捏合手势 */
interface GestureEvent extends UIEvent {
    scale: number;
    clientX: number;
    clientY: number;
}

function Stage(props: ViewerProps & { at: number }) {
    let dialog!: HTMLDialogElement;
    let picture!: HTMLImageElement;
    const [view, setView] = createSignal({ scale: 1, x: 0, y: 0 });
    const image = () => props.images[props.at];

    /** 以指针所在处为中心缩放，那一点不动 */
    const zoom = (to: number, px = innerWidth / 2, py = innerHeight / 2) =>
        setView((was) => {
            const scale = Math.max(1, Math.min(MAX, to));
            if (scale === 1) return { scale, x: 0, y: 0 };
            const box = picture.parentElement!.getBoundingClientRect();
            const cx = px - (box.left + box.width / 2);
            const cy = py - (box.top + box.height / 2);
            const by = scale / was.scale;
            return {
                scale,
                x: cx - (cx - was.x) * by,
                y: cy - (cy - was.y) * by,
            };
        });
    const pan = (dx: number, dy: number) =>
        setView((was) =>
            was.scale === 1 ? was : { ...was, x: was.x + dx, y: was.y + dy },
        );

    onMount(() => {
        dialog.showModal?.();
        play(dialog, [{ opacity: 0 }, { opacity: 1 }], {
            duration: 160,
            easing: "ease-out",
        });
        if (props.origin) {
            takeAfter(picture, props.origin.querySelector("img"));
            flyFrom(picture, props.origin.getBoundingClientRect(), SMOOTH);
        }
        let base = 1;
        const start = (e: Event) => {
            e.preventDefault();
            base = view().scale;
        };
        const change = (e: Event) => {
            e.preventDefault();
            const at = e as GestureEvent;
            zoom(base * at.scale, at.clientX, at.clientY);
        };
        dialog.addEventListener("gesturestart", start);
        dialog.addEventListener("gesturechange", change);
        onCleanup(() => dialog.close?.());
    });
    createEffect(
        on(
            () => props.at,
            () => setView({ scale: 1, x: 0, y: 0 }),
            { defer: true },
        ),
    );

    const turn = (by: number) => {
        const next = props.at + by;
        if (next >= 0 && next < props.images.length) props.onTurn(next);
    };
    return (
        <dialog
            ref={(el) => (dialog = el)}
            class="bk-viewer"
            aria-label={props.label}
            onCancel={(e) => {
                e.preventDefault();
                props.onClose();
            }}
            onWheel={(e) => {
                e.preventDefault();
                if (e.ctrlKey || view().scale === 1)
                    zoom(
                        view().scale * Math.exp(-e.deltaY * 0.006),
                        e.clientX,
                        e.clientY,
                    );
                else pan(-e.deltaX, -e.deltaY);
            }}
            onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "=" || e.key === "+") zoom(view().scale * 1.4);
                else if (e.key === "-") zoom(view().scale / 1.4);
                else if (e.key === "0") zoom(1);
                else if (e.key === "ArrowLeft") turn(-1);
                else if (e.key === "ArrowRight") turn(1);
                else return;
                e.preventDefault();
            }}
        >
            <div
                class="bk-viewer-stage"
                classList={{ zoomed: view().scale > 1 }}
                onClick={(e) => {
                    if (e.target === e.currentTarget) props.onClose();
                }}
            >
                {/* 每张图各用一个元素：换张时先前那张的样子不会沾到下一张上 */}
                <Show when={image()} keyed>
                    {({ url, width, height }) => (
                        <img
                            ref={(el) => (picture = el)}
                            class="paper-figure"
                            src={url}
                            width={width}
                            height={height}
                            alt={props.label}
                            draggable={false}
                            style={{
                                "--ratio": width / height || 1,
                                "--own": `${width}px`,
                                translate: `${view().x}px ${view().y}px`,
                                scale: view().scale,
                            }}
                            onPointerDown={(e) => {
                                if (!e.button)
                                    e.currentTarget.setPointerCapture?.(
                                        e.pointerId,
                                    );
                            }}
                            onPointerMove={(e) => {
                                if (e.buttons & 1)
                                    pan(e.movementX, e.movementY);
                            }}
                            onDblClick={(e) =>
                                zoom(
                                    view().scale > 1 ? 1 : 2.5,
                                    e.clientX,
                                    e.clientY,
                                )
                            }
                        />
                    )}
                </Show>
            </div>
            <div class="bk-viewer-foot">
                {props.children}
                <span class="ui-tools">
                    <Show when={props.images.length > 1}>
                        <For
                            each={[
                                ["chevronLeft", -1, s.previousImage] as const,
                                ["chevronRight", 1, s.nextImage] as const,
                            ]}
                        >
                            {([icon, by, title]) => (
                                <button
                                    type="button"
                                    class="ui-icon"
                                    title={title}
                                    disabled={!props.images[props.at + by]}
                                    onClick={() => turn(by)}
                                >
                                    <Icon name={icon} size={16} />
                                </button>
                            )}
                        </For>
                    </Show>
                    <button
                        type="button"
                        class="ui-icon"
                        title={s.zoomOut}
                        disabled={view().scale === 1}
                        onClick={() => zoom(view().scale / 1.6)}
                    >
                        <Icon name="zoomOut" size={16} />
                    </button>
                    <button
                        type="button"
                        class="ui-icon"
                        title={s.zoomIn}
                        disabled={view().scale >= MAX}
                        onClick={() => zoom(view().scale * 1.6)}
                    >
                        <Icon name="zoomIn" size={16} />
                    </button>
                    <button
                        type="button"
                        class="ui-icon"
                        title={s.close}
                        onClick={() => props.onClose()}
                    >
                        <Icon name="close" size={16} />
                    </button>
                </span>
            </div>
        </dialog>
    );
}

export default function Viewer(props: ViewerProps) {
    return (
        <Show when={props.at !== undefined && props.images[props.at]}>
            <Portal>
                <Stage {...props} at={props.at!} />
            </Portal>
        </Show>
    );
}
