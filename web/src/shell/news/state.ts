// state —— 「新功能」什么时候出现：装上新版本后第一次打开应用时弹出一次，
// 看过就记住；以后从「帮助」菜单或命令面板再看。

import { createSignal } from "solid-js";
import { inMac } from "../native";

/** 有值得一说的新东西才改，小修小补不打扰人 */
export const EDITION = "0.5";
const KEY = "texlate-news";

/** 等第一屏画完再出现，毫秒 */
const SETTLE = 700;

const [shown, setShown] = createSignal(false);
export const newsShown = shown;
export const openNews = (): void => void setShown(true);

export function closeNews(): void {
    setShown(false);
    try {
        localStorage.setItem(KEY, EDITION);
    } catch {
        // 存不下就下次再问
    }
}

function seen(): boolean {
    try {
        return localStorage.getItem(KEY) === EDITION;
    } catch {
        return true;
    }
}

/** 只在 Mac 应用里主动弹出；返回的函数取消还没到点的那一次 */
export function introduceNews(): () => void {
    if (!inMac() || seen()) return () => {};
    const timer = window.setTimeout(openNews, SETTLE);
    return () => window.clearTimeout(timer);
}
