// notices —— 「翻译完成时通知」这个开关：用户想不想收，加上系统许不许发。

import { createSignal, onCleanup, onMount } from "solid-js";
import { inMac, tell } from "../shell/native";
import { notices } from "../stores/announce";

type Permission = NotificationPermission | "unsupported";

const [permission, setPermission] = createSignal<Permission>("default");
export { permission };

async function read(ask = false): Promise<Permission> {
    if (inMac()) return (await tell("permission", { ask })) ?? "default";
    if (typeof Notification === "undefined") return "unsupported";
    // 很旧的实现不返回 Promise，请求之后再读一次就是结果
    if (ask) await Notification.requestPermission();
    return Notification.permission;
}
const refresh = async () => void setPermission(await read());

/** 须在组件内调用：从系统设置改完回来时跟着更新 */
export function followPermission(): void {
    onMount(() => {
        void refresh();
        window.addEventListener("focus", refresh);
        onCleanup(() => window.removeEventListener("focus", refresh));
    });
}

/** 系统或浏览器明确拒绝了，在这里打不开 */
export const refused = (): boolean =>
    permission() === "denied" || permission() === "unsupported";

/** 现在译完会不会发通知。Mac 应用在第一次要发时自己请求权限，网页只能在点击时请求 */
export const willNotify = (): boolean =>
    notices.get() === "on" &&
    (permission() === "granted" || (permission() === "default" && inMac()));

/** 须在点击里调用，否则浏览器不让请求权限 */
export async function setNotify(on: boolean): Promise<void> {
    notices.set(on ? "on" : "off");
    if (on && permission() === "default") setPermission(await read(true));
}
