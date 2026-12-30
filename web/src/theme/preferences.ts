import { createSignal } from "solid-js";

import { look, refreshType, tune, TYPE_KEY } from "../typography/settings";
import { PALETTE_IDS, type PaperSlot, type PaperThemeChoice } from "./catalog";

export const UI_THEME_IDS = ["auto", "light", "dark"] as const;

/** 存在这台电脑上的一个选择，缺省是第一个值 */
export function preference<T extends string>(
    key: string,
    values: readonly T[],
) {
    const read = (): T => {
        try {
            const saved = localStorage.getItem(key);
            return values.find((v) => v === saved) ?? values[0];
        } catch {
            return values[0];
        }
    };
    const [get, update] = createSignal<T>(read());
    const set = (next: T) => {
        update(() => next);
        try {
            localStorage.setItem(key, next);
        } catch {
            // 隐私模式下仅在当前页面生效。
        }
    };
    return { key, get, set, refresh: () => update(read) };
}

export const uiPalette = preference("texlate-ui-palette", PALETTE_IDS);
export const uiTheme = preference("texlate-ui-theme", UI_THEME_IDS);
const system =
    typeof window !== "undefined"
        ? window.matchMedia?.("(prefers-color-scheme: dark)")
        : undefined;
const [systemDark, setSystemDark] = createSignal(!!system?.matches);

export function interfaceScheme(): "light" | "dark" {
    const choice = uiTheme.get();
    return choice === "auto" ? (systemDark() ? "dark" : "light") : choice;
}

/** 阅读器的纸色，是排版设置里的一项：浅色与深色外观各记一种，换预设时跟着换 */
export const paperTheme = {
    key: TYPE_KEY,
    get: () => look()[interfaceScheme()],
    set: (paper: PaperThemeChoice) => tune({ [interfaceScheme()]: paper }),
    refresh: refreshType,
};

/** 标签页之间只同步发生变化的偏好。浏览器从后退缓存唤醒时重新读取偏好。 */
export function watchAppearance() {
    const preferences = [uiTheme, uiPalette, paperTheme];
    const syncSystem = () => setSystemDark(!!system?.matches);
    const syncTabs = (event: StorageEvent) => {
        if (event.storageArea && event.storageArea !== localStorage) return;
        for (const pref of preferences) {
            if (event.key === null || event.key === pref.key) pref.refresh();
        }
    };
    const resume = (event: PageTransitionEvent) => {
        if (!event.persisted) return;
        syncSystem();
        for (const pref of preferences) pref.refresh();
    };
    syncSystem();
    system?.addEventListener?.("change", syncSystem);
    window.addEventListener("storage", syncTabs);
    window.addEventListener("pageshow", resume);
    return () => {
        system?.removeEventListener?.("change", syncSystem);
        window.removeEventListener("storage", syncTabs);
        window.removeEventListener("pageshow", resume);
    };
}

// 根节点应用配色之后再发布实际色值，避免阅读器在同一轮更新读到旧 CSS。
const [interfacePaper, setInterfacePaper] = createSignal<PaperSlot | null>(
    null,
);
export { interfacePaper };

export function applyInterfaceTheme(el: HTMLElement) {
    const scheme = interfaceScheme();
    el.dataset.theme = scheme;
    el.dataset.palette = uiPalette.get();
    el.style.colorScheme = scheme;
    const css = getComputedStyle(el);
    const background = css.getPropertyValue("--paper").trim();
    const foreground = css.getPropertyValue("--ink").trim();
    setInterfacePaper(
        background && foreground ? { background, foreground } : null,
    );
    el.ownerDocument
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute("content", background);
}
