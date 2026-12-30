// mac —— 与 Mac 应用的日常往来：菜单栏、程序坞角标、交来的文件与页面跳转。
// 在浏览器里整段不启用。

import { createEffect, onCleanup } from "solid-js";
import { currentLang, langChoice } from "../i18n";
import { navigate } from "../router";
import { taskStore } from "../stores/tasks";
import { toast } from "../stores/toastStore";
import { commandSets, invoke } from "../ui/commands";
import { handFiles, setDragged } from "./inbox";
import { findCommand, menuSummary } from "./menubar";
import { inMac, onMac, tell, type Handed } from "./native";
import { sh } from "./strings";
import { bindWindow } from "./window";

/** 应用把文件放在它自己的地址上，取一次即失效。有读不到的就报出名字，其余的照常交 */
async function receive(list: Handed[]): Promise<void> {
    const read = await Promise.allSettled(
        list.map(async ({ name, url }) => {
            const body = await (await fetch(url)).blob();
            return new File([body], name, { type: body.type });
        }),
    );
    handFiles(
        read.flatMap((one) => (one.status === "fulfilled" ? one.value : [])),
    );
    const lost = list.filter((_, i) => read[i]!.status === "rejected");
    if (lost.length) toast.err(sh.unreadable(lost.map(({ name }) => name)));
}

export function bindMac(root: HTMLElement): void {
    if (!inMac()) return;
    bindWindow(root);

    onCleanup(
        onMac((event) => {
            if (event.type === "command") {
                const command = findCommand(commandSets(), event.id);
                if (command) invoke(command);
            } else if (event.type === "go") navigate(event.href);
            else if (event.type === "files") void receive(event.files);
            else if (event.type === "dragging") setDragged(event);
        }),
    );

    let sent = "";
    createEffect(() => {
        const body = {
            language: currentLang(),
            chosen: langChoice() !== "auto",
            menus: menuSummary(commandSets()),
        };
        const next = JSON.stringify(body);
        if (next === sent) return;
        sent = next;
        void tell("menus", body);
    });
    createEffect(() => {
        void tell("badge", { count: taskStore.activeCount() });
    });
    // 画出第一帧之后再撤启动画面
    requestAnimationFrame(() =>
        requestAnimationFrame(() => void tell("ready")),
    );
}
