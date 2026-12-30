// inbox —— 从访达、程序坞或窗口任意位置交来的文件，先放在这里，由翻译页取走。

import { createSignal } from "solid-js";
import { navigate, route } from "../router";

const [files, setFiles] = createSignal<File[]>([]);

/** 等着翻译的文件；翻译页在 effect 里看它，有就 takeFiles */
export const waitingFiles = files;

/** 正拖在窗口上的文件：一共几个，能翻译的几个。松手之前网页看不到，只有 Mac 应用会说 */
export const [dragged, setDragged] = createSignal<{
    files: number;
    usable: number;
}>();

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
