// inbox —— 交给翻译页的事：从访达、程序坞或窗口任意位置拖来的文件，别的页面上选中的论文，
// 以及「翻译新论文」。

import { createSignal } from "solid-js";
import type { PaperCard } from "../api/client";
import { navigate, route } from "../router";

/** 正拖在窗口上的文件：一共几个，能翻译的几个。松手之前网页看不到，只有 Mac 应用会说 */
export const [dragged, setDragged] = createSignal<{
    files: number;
    usable: number;
}>();

const toHome = (): void => {
    if (route().page !== "home") navigate({ page: "home" });
};

/** 放进去就到翻译页；翻译页在 effect 里看 waiting，有就取走 */
function tray<T>() {
    const [waiting, setWaiting] = createSignal<T[]>([]);
    return {
        waiting,
        hand(next: readonly T[]): void {
            if (!next.length) return;
            setWaiting((list) => [...list, ...next]);
            toHome();
        },
        take(): T[] {
            const list = waiting();
            setWaiting([]);
            return list;
        },
    };
}

/** 等着翻译的文件 */
export const {
    waiting: waitingFiles,
    hand: handFiles,
    take: takeFiles,
} = tray<File>();
/** 等着翻译的论文，连同已经知道的题目和作者 */
export const {
    waiting: waitingPapers,
    hand: handPapers,
    take: takePapers,
} = tray<PaperCard>();

const [asked, setAsked] = createSignal(0);

/** 每说一次「翻译新论文」就加一；翻译页看到后把输入框让出来 */
export const newAsked = asked;

export function askNew(): void {
    setAsked((n) => n + 1);
    toHome();
}
