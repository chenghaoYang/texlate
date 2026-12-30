// 抽屉右边那条可以拖的边：拖动、方向键改宽度，双击或 Home 键还原，宽度记在这台电脑上。

import {
    createEffect,
    createSignal,
    on,
    onCleanup,
    onMount,
    type Accessor,
} from "solid-js";
import { dragBar } from "../logic/dragBar";
import { clamp } from "../logic/paneUtils";
import { p } from "./strings";

const KEPT = "texlate.reader.sideWidth";
export const USUAL = 212;
const LEAST = 200;
const MOST = 520;
/** 抽屉最多占窗口的这么多 */
const SHARE = 0.6;
const STEP = { small: 16, large: 40 };
const SETTLE_MS = 120;

const widest = (view: number) => Math.min(MOST, Math.floor(view * SHARE));
const narrowest = (view: number) => Math.min(LEAST, widest(view));

/** 窗口宽 `view` 时，抽屉能有多宽 */
export const drawerWidth = (width: number, view: number): number =>
    clamp(Math.round(width), narrowest(view), widest(view));

/** 抽屉这么宽时，页面小样画多宽 */
export const thumbWidth = (width: number): number =>
    clamp(width - 80, 120, 360);

function saved(): number {
    try {
        return Number(localStorage.getItem(KEPT)) || USUAL;
    } catch {
        return USUAL;
    }
}

function keep(width: number): void {
    try {
        localStorage.setItem(KEPT, String(width));
    } catch {
        /* 存不了就只在这次有效 */
    }
}

export interface DrawerSize {
    now: Accessor<number>;
    least: Accessor<number>;
    most: Accessor<number>;
    /** 小样的宽度，抽屉停下来才跟着变，免得边拖边重画 */
    thumb: Accessor<number>;
    set(width: number): void;
    /** 记下现在的宽度 */
    keep(): void;
}

/** 须在组件内调用。窗口变窄时抽屉跟着让，记着的宽度不动 */
export function createDrawerSize(): DrawerSize {
    const [view, setView] = createSignal(window.innerWidth);
    const [picked, setPicked] = createSignal(saved());
    const now = () => drawerWidth(picked(), view());
    const [thumb, setThumb] = createSignal(thumbWidth(now()));

    onMount(() => {
        const measure = () => setView(window.innerWidth);
        window.addEventListener("resize", measure);
        onCleanup(() => window.removeEventListener("resize", measure));
    });
    createEffect(
        on(
            now,
            (width) => {
                const settled = window.setTimeout(
                    () => setThumb(thumbWidth(width)),
                    SETTLE_MS,
                );
                onCleanup(() => window.clearTimeout(settled));
            },
            { defer: true },
        ),
    );

    return {
        now,
        least: () => narrowest(view()),
        most: () => widest(view()),
        thumb,
        set: (width) => setPicked(drawerWidth(width, view())),
        keep: () => keep(now()),
    };
}

export default function DrawerEdge(props: { size: DrawerSize }) {
    const [held, setHeld] = createSignal(false);
    const settle = (width: number) => {
        props.size.set(width);
        props.size.keep();
    };
    const onPointerDown = (e: PointerEvent) => {
        if (e.button) return;
        const offset = props.size.now() - e.clientX;
        setHeld(true);
        dragBar(e, {
            move: (x) => props.size.set(x + offset),
            end() {
                setHeld(false);
                props.size.keep();
            },
        });
    };
    const onKeyDown = (e: KeyboardEvent) => {
        const toward = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
        if (!toward && e.key !== "Home") return;
        e.preventDefault();
        if (!toward) return settle(USUAL);
        const by = e.shiftKey ? STEP.large : STEP.small;
        settle(props.size.now() + toward * by);
    };
    return (
        <div
            class="rd-drawer-edge"
            classList={{ held: held() }}
            role="separator"
            tabindex="0"
            aria-orientation="vertical"
            aria-label={p.edge}
            aria-valuenow={props.size.now()}
            aria-valuemin={props.size.least()}
            aria-valuemax={props.size.most()}
            title={p.edgeTip}
            onPointerDown={onPointerDown}
            onKeyDown={onKeyDown}
            onDblClick={() => settle(USUAL)}
        />
    );
}
