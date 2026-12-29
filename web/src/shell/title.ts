// title —— 窗口标题：出现在「窗口」菜单、调度中心与浏览器标签上。
// 阅读页的标题带着进度，由阅读器自己写。

import { createEffect } from "solid-js";
import { t } from "../i18n";
import { route } from "../router";
import { inMac } from "./native";
import { EXPLORE, SHELVES } from "./places";
import { sh } from "./strings";

/** 须在组件内调用一次 */
export function watchTitle(): void {
    createEffect(() => {
        const { page } = route();
        if (page === "reader") return;
        const name =
            page === "settings"
                ? sh.settings
                : [...EXPLORE, ...SHELVES].find((place) => place.page === page)
                      ?.label;
        // Mac 应用的名字已经在菜单栏里
        document.title = name
            ? inMac()
                ? name
                : `${name} · ${t.appName}`
            : t.appName;
    });
}
