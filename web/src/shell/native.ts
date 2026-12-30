// native —— 与 Mac 应用通话的唯一入口。在浏览器里 inMac() 为 false，tell 不做任何事。
// 网页发消息用 tell；应用发来的消息是 window 上的 texlate-mac 事件，用 onMac 接收。
// 另一端在 scripts/macos/app/Reader.swift，两边的消息名必须一致。

import type { MenuSummary } from "./menubar";

/** 每种消息：[随带内容, 答复] */
interface Calls {
    /** 界面已经画出来，可以撤掉启动画面 */
    ready: [object, void];
    /** 开始拖动窗口 */
    drag: [object, void];
    /** 双击标题栏 */
    titleDoubleClick: [object, void];
    /** 外观选择与底色，用于窗口材质和下次启动时的底色 */
    look: [{ scheme: string; paper: string }, void];
    /** 侧栏占着的宽度，不占时为 0；决定露不露系统材质，也用于下次启动时的底色 */
    sidebar: [{ width: number }, void];
    /** chosen 为真表示用户指定了界面语言，不再跟随系统 */
    menus: [{ language: string; chosen: boolean; menus: MenuSummary[] }, void];
    /** 光标是否在可编辑的文字里：决定「撤销」归输入框还是归应用 */
    typing: [{ on: boolean }, void];
    badge: [{ count: number }, void];
    /** 应用不在前台时发系统通知；答复 false 表示没有发，由页面自己提示 */
    notify: [
        { id: string; title: string; body: string; href: string },
        boolean,
    ];
    /** 通知权限；ask 为真时在未决定的情况下请求一次 */
    permission: [{ ask?: boolean }, NotificationPermission];
    /** 打开系统设置里本应用的通知页 */
    notificationSettings: [object, void];
    /** 在访达里打开所在的文件夹并选中它；答复 false 表示那里没有东西 */
    reveal: [{ path: string }, boolean];
    /** 应用自己的版本号，如 0.5.0 */
    version: [object, string];
}

/** 从访达交来的一个文件：名字，和只能取一次的地址 */
export interface Handed {
    name: string;
    url: string;
}

/** 应用发来的消息 */
export type MacEvent =
    | { type: "command"; id: string }
    | { type: "go"; href: string }
    | { type: "fullscreen"; on: boolean }
    /** 有文件拖到窗口上：一共几个，能翻译的几个 */
    | { type: "dragging"; files: number; usable: number }
    | { type: "files"; files: Handed[] };

interface Port {
    postMessage(body: unknown): Promise<unknown>;
}

const port = (): Port | undefined =>
    typeof window === "undefined"
        ? undefined
        : (window as { webkit?: { messageHandlers?: { shell?: Port } } }).webkit
              ?.messageHandlers?.shell;

export const inMac = (): boolean => !!port();

/** 不在 Mac 应用里、或应用没有应答时兑现为 undefined */
export async function tell<K extends keyof Calls>(
    type: K,
    body: Calls[K][0] = {},
): Promise<Calls[K][1] | undefined> {
    try {
        const reply = await port()?.postMessage({ ...body, type });
        return reply as Calls[K][1] | undefined;
    } catch {
        return undefined;
    }
}

export function onMac(handle: (event: MacEvent) => void): () => void {
    const listener = (e: Event) => handle((e as CustomEvent<MacEvent>).detail);
    window.addEventListener("texlate-mac", listener);
    return () => window.removeEventListener("texlate-mac", listener);
}
