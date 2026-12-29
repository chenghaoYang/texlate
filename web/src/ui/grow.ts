// 输入框随内容长高。macOS 26.2 起浏览器自己会（field-sizing），更早的系统在这里量。

import { createEffect } from "solid-js";

/** 须在组件内调用。`text` 是框里的字；最高多高由样式表的 max-height 定 */
export function growWith(field: HTMLTextAreaElement, text: () => string): void {
    if (globalThis.CSS?.supports?.("field-sizing", "content")) return;
    createEffect(() => {
        text();
        field.style.height = "auto";
        // 还没放进页面时量不到，先不管
        if (field.scrollHeight) field.style.height = `${field.scrollHeight}px`;
    });
}
