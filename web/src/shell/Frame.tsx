// Frame —— 应用骨架：左侧栏、分隔条与页面。侧栏占一栏时页面让开；
// 收起后把指针停在左边缘，侧栏会滑出来盖在页面上。

import {
    createEffect,
    createSignal,
    on,
    onCleanup,
    Show,
    type JSX,
} from "solid-js";
import Icon from "../components/Icon";
import { play } from "../motion/spring";
import { navSeq } from "../router";
import { overlayOpen, typing } from "../ui/keys";
import { tell } from "./native";
import Sidebar from "./Sidebar";
import {
    docked,
    floating,
    narrow,
    resize,
    setFloating,
    setFolded,
    SIDE,
    toggleSide,
    width,
} from "./sideState";
import { sh } from "./strings";
import "../styles/shell.css";

const GLIDE = { duration: 260, easing: "cubic-bezier(0.32, 0.72, 0, 1)" };
/** 指针在左边缘停这么久才滑出，避免路过时误触 */
const DWELL_MS = 120;
/** 指针离开侧栏后等这么久才收回，允许手抖 */
const LINGER_MS = 240;

export default function Frame(props: { children: JSX.Element }) {
    let side!: HTMLElement;
    let main!: HTMLDivElement;
    let toggle!: HTMLButtonElement;
    /** 收起动画期间侧栏留在原处，由滑过来的页面盖住 */
    const [covering, setCovering] = createSignal(false);
    const [dragging, setDragging] = createSignal(false);

    const state = () =>
        docked() ? "docked" : floating() ? "floating" : "folded";

    /** 改变开合并让页面滑到新位置；布局只变一次，动画只动 transform */
    const glide = (change: () => void) => {
        const from = docked() ? width() : 0;
        const key = toggle.offsetLeft;
        change();
        const to = docked() ? width() : 0;
        if (from === to) return;
        play(
            toggle,
            [
                { transform: `translateX(${key - toggle.offsetLeft}px)` },
                { transform: "none" },
            ],
            GLIDE,
        );
        const slide = play(
            main,
            [
                { transform: `translateX(${from - to}px)` },
                { transform: "none" },
            ],
            GLIDE,
        );
        if (!slide) return;
        setCovering(true);
        void slide.finished.catch(() => {}).then(() => setCovering(false));
    };

    let retreat: Animation | undefined;
    const slideOut = (how: "hover" | "open") => {
        retreat?.cancel();
        retreat = undefined;
        if (floating()) {
            setFloating(how);
            return;
        }
        setFloating(how);
        play(
            side,
            [{ transform: "translateX(-100%)" }, { transform: "none" }],
            GLIDE,
        );
    };
    const slideBack = () => {
        if (!floating() || retreat) return;
        retreat = play(
            side,
            [{ transform: "none" }, { transform: "translateX(-104%)" }],
            { duration: 200, easing: GLIDE.easing },
            { fill: "forwards" },
        );
        if (!retreat) {
            setFloating(undefined);
            return;
        }
        const current = retreat;
        void current.finished.then(
            () => {
                setFloating(undefined);
                current.cancel();
                if (retreat === current) retreat = undefined;
            },
            () => {},
        );
    };

    const press = (e: MouseEvent) => {
        const byKeyboard = e.detail === 0;
        if (narrow()) {
            if (floating()) slideBack();
            else slideOut("open");
            // 键盘打开后焦点进到侧栏里，不必再找
            if (byKeyboard && floating())
                side.querySelector<HTMLElement>("[tabindex='0']")?.focus();
            return;
        }
        if (byKeyboard) toggleSide();
        else glide(toggleSide);
    };

    // 左边缘：停一下才滑出，拖着论文过来也算
    let dwell: number | undefined;
    const approach = () => {
        window.clearTimeout(dwell);
        dwell = window.setTimeout(() => slideOut("hover"), DWELL_MS);
    };
    const pass = () => window.clearTimeout(dwell);

    createEffect(() => {
        const how = floating();
        if (!how) return;
        let linger: number | undefined;
        const track = (e: MouseEvent) => {
            window.clearTimeout(linger);
            linger = undefined;
            // 从左侧出窗口不算离开，指针往往只是冲过了头
            if (how !== "hover" || e.clientX <= width() + 12) return;
            linger = window.setTimeout(slideBack, LINGER_MS);
        };
        const escape = (e: KeyboardEvent) => {
            // 侧栏上还开着菜单，或正在给分组改名时，先退那一层
            if (e.key !== "Escape" || overlayOpen() || typing(e.target)) return;
            e.preventDefault();
            e.stopPropagation();
            const inside = side.contains(document.activeElement);
            slideBack();
            if (inside) toggle.focus();
        };
        window.addEventListener("pointermove", track);
        window.addEventListener("dragover", track);
        window.addEventListener("keydown", escape, true);
        onCleanup(() => {
            window.clearTimeout(linger);
            window.removeEventListener("pointermove", track);
            window.removeEventListener("dragover", track);
            window.removeEventListener("keydown", escape, true);
        });
    });
    // 选好去处就收回；窗口变宽后由固定的那一栏接手
    createEffect(on(navSeq, slideBack, { defer: true }));
    createEffect(() => {
        if (docked()) setFloating(undefined);
    });
    onCleanup(pass);

    createEffect(() => {
        void tell("sidebar", { width: docked() || covering() ? width() : 0 });
    });

    const drag = (e: PointerEvent & { currentTarget: HTMLElement }) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const handle = e.currentTarget;
        const offset = e.clientX - width();
        handle.setPointerCapture?.(e.pointerId);
        setDragging(true);
        const move = (at: PointerEvent) => {
            const px = at.clientX - offset;
            setFolded(px < SIDE.fold);
            if (px >= SIDE.fold) resize(px);
        };
        const end = () => {
            setDragging(false);
            handle.removeEventListener("pointermove", move);
            handle.removeEventListener("pointerup", end);
            handle.removeEventListener("pointercancel", end);
        };
        handle.addEventListener("pointermove", move);
        handle.addEventListener("pointerup", end);
        handle.addEventListener("pointercancel", end);
    };
    const nudge = (e: KeyboardEvent) => {
        const next =
            e.key === "ArrowLeft"
                ? width() - 16
                : e.key === "ArrowRight"
                  ? width() + 16
                  : e.key === "Home"
                    ? SIDE.min
                    : e.key === "End"
                      ? SIDE.max
                      : undefined;
        if (next === undefined) return;
        e.preventDefault();
        resize(next);
    };

    return (
        <div
            class="shell"
            data-side={state()}
            data-covering={covering() ? "" : undefined}
            data-dragging={dragging() ? "" : undefined}
            style={{ "--side": `${width()}px` }}
        >
            <button
                type="button"
                class="ui-icon shell-toggle"
                ref={(el) => (toggle = el)}
                aria-label={docked() || floating() ? sh.hideSide : sh.showSide}
                title={`${docked() || floating() ? sh.hideSide : sh.showSide} ⌃⌘S`}
                aria-controls="shell-side"
                onClick={press}
            >
                <Icon name="sidebar" size={18} />
            </button>
            <Sidebar ref={(el) => (side = el)} />
            <div class="shell-main" ref={(el) => (main = el)}>
                {props.children}
            </div>
            {/* 拖动时可能已经越过收起的界限，手柄要留到松手为止 */}
            <Show when={docked() || dragging()}>
                <div
                    class="shell-divider"
                    role="separator"
                    tabindex="0"
                    aria-orientation="vertical"
                    aria-label={sh.sideWidth}
                    aria-controls="shell-side"
                    aria-valuenow={width()}
                    aria-valuemin={SIDE.min}
                    aria-valuemax={SIDE.max}
                    onPointerDown={drag}
                    onDblClick={() => resize(SIDE.initial)}
                    onKeyDown={nudge}
                />
            </Show>
            <Show when={!docked() && !dragging()}>
                <Show when={floating() === "open"}>
                    <div class="shell-away" onPointerDown={slideBack} />
                </Show>
                <div
                    class="shell-edge"
                    onPointerEnter={approach}
                    onPointerLeave={pass}
                    onDragEnter={approach}
                    onDragLeave={pass}
                />
            </Show>
        </div>
    );
}
