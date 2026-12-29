// sideState —— 侧栏的宽度与开合。宽窗口里它占一栏；收起后或窄窗口里它浮在内容上面，
// 用完即走。阅读论文时默认收起，并单独记住用户的选择。

import { createSignal } from "solid-js";
import { immersive } from "../router";

export const SIDE = {
    initial: 240,
    min: 200,
    max: 320,
    /** 拖到比这更窄就收起 */
    fold: 160,
} as const;

/** 窗口比这窄时，侧栏不再占一栏 */
const ROOM = "(max-width: 999.98px)";

const KEYS = {
    width: "texlate-sidebar-width",
    page: "texlate-sidebar-folded",
    reading: "texlate-sidebar-folded-reading",
};

function load(key: string): string | null {
    try {
        return localStorage.getItem(key);
    } catch {
        return null;
    }
}

function save(key: string, value: string): void {
    try {
        localStorage.setItem(key, value);
    } catch {
        // 隐私模式下只在本次会话生效
    }
}

const clamp = (px: number): number =>
    Math.round(Math.min(SIDE.max, Math.max(SIDE.min, px)));

const [width, setWidth] = createSignal(
    clamp(Number(load(KEYS.width)) || SIDE.initial),
);
const [foldedPage, setFoldedPage] = createSignal(load(KEYS.page) === "1");
const [foldedReading, setFoldedReading] = createSignal(
    load(KEYS.reading) !== "0",
);
const query =
    typeof window === "undefined" ? undefined : window.matchMedia?.(ROOM);
const [narrow, setNarrow] = createSignal(!!query?.matches);
query?.addEventListener?.("change", (e) => setNarrow(e.matches));

/** 浮出方式：hover 随指针离开收回，open 停在那里直到点别处 */
const [floating, setFloating] = createSignal<"hover" | "open">();

export { floating, narrow, setFloating, width };

const folded = (): boolean => (immersive() ? foldedReading() : foldedPage());

/** 占着一栏 */
export const docked = (): boolean => !narrow() && !folded();

export function setFolded(next: boolean): void {
    if (immersive()) {
        setFoldedReading(next);
        save(KEYS.reading, next ? "1" : "0");
    } else {
        setFoldedPage(next);
        save(KEYS.page, next ? "1" : "0");
    }
}

/** 显示或收起；窄窗口里没有地方放一栏，改为浮出 */
export function toggleSide(): void {
    if (narrow()) setFloating(floating() ? undefined : "open");
    else {
        setFloating(undefined);
        setFolded(docked());
    }
}

export function resize(px: number): void {
    setWidth(clamp(px));
    save(KEYS.width, String(width()));
}

/** 测试用：回到初始状态 */
export function resetSidebar(): void {
    setWidth(SIDE.initial);
    setFoldedPage(false);
    setFoldedReading(true);
    setNarrow(false);
    setFloating(undefined);
}
