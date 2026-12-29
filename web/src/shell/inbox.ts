// inbox —— 交给翻译页的事：从访达、程序坞或窗口任意位置拖来的文件，以及「翻译新论文」。

import { createSignal } from "solid-js";
import { navigate, route } from "../router";

const [files, setFiles] = createSignal<File[]>([]);

/** 等着翻译的文件；翻译页在 effect 里看它，有就 takeFiles */
export const waitingFiles = files;

export function handFiles(next: File[]): void {
    if (!next.length) return;
    setFiles((list) => [...list, ...next]);
    if (route().page !== "home") navigate({ page: "home" });
}

export function takeFiles(): File[] {
    const list = files();
    setFiles([]);
    return list;
}

const [asked, setAsked] = createSignal(0);

/** 每说一次「翻译新论文」就加一；翻译页看到后把输入框让出来 */
export const newAsked = asked;

export function askNew(): void {
    setAsked((n) => n + 1);
    if (route().page !== "home") navigate({ page: "home" });
}
