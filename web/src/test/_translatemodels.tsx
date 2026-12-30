// 在 jsdom 里打开设置中的「翻译模型」，以及人在上面会做的那些动作。

import type { Mock } from "vitest";
import type { Channel, ChannelRoute } from "../api/client";
import Models from "../channels/Models";
import { settingsStore } from "../stores/settings";
import { toast } from "../stores/toastStore";
import { clearUndo } from "../stores/undo";
import { MenuHost } from "../ui/menu";
import { serve, type ApiName, type Fake } from "./_channels";
import { all, button, q } from "./_settingspage";
import { flush } from "./_taskkit";
import { mountToBody } from "./helpers";

/** 等请求、改动的队列和画面都停下来 */
export const settle = async (): Promise<void> => {
    for (let i = 0; i < 4; i++) await flush();
};

/** 返回假服务里的那份清单；more 是打开之前就有的情况 */
export async function open(
    mocks: Record<ApiName, Mock>,
    channels: Channel[],
    route?: ChannelRoute,
    more: Partial<Fake> = {},
): Promise<Fake> {
    toast.clear();
    clearUndo();
    const fake = Object.assign(serve(mocks, channels, route), more);
    await settingsStore.refreshChannels();
    mountToBody(() => (
        <main>
            <Models />
            <MenuHost />
        </main>
    ));
    await settle();
    return fake;
}

const nameOf = (row: Element) =>
    row.querySelector("label span")!.firstChild!.textContent!;
/** 能选的每一行叫什么 */
export const names = (): string[] => all(".set-option").map(nameOf);
export function option(name: string): HTMLElement {
    const found = all(".set-option").find((row) => nameOf(row) === name);
    if (!found) throw new Error(`清单里没有「${name}」`);
    return found;
}
export const radio = (name: string): HTMLInputElement =>
    option(name).querySelector("input")!;
export const picked = (): string[] =>
    names().filter((name) => radio(name).checked);
/** 名字下面写的几行 */
export const under = (name: string): (string | null)[] =>
    [...option(name).querySelectorAll("label small")].map(
        (el) => el.textContent,
    );
/** 右边写的上一次试的结果 */
export const last = (name: string): string | null =>
    option(name).querySelector(".mod-last")!.textContent;

/** 一个服务的「…」 */
export const more = (service: string): HTMLButtonElement =>
    button(`“${service}”的更多操作`);
export const menu = (): (string | null)[] =>
    all(".ui-menu [role^=menuitem]").map((el) => el.textContent);
/** 点开一个按钮的菜单，选其中一项 */
export async function command(
    from: HTMLButtonElement,
    label: string,
): Promise<void> {
    from.click();
    await settle();
    all(".ui-menu [role^=menuitem]")
        .find((el) => el.textContent!.startsWith(label))!
        .click();
    await settle();
}

export const dialog = (): HTMLDialogElement => {
    const found = q<HTMLDialogElement>("dialog");
    if (!found) throw new Error("没有打开对话框");
    return found;
};
