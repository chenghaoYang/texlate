// 断开时没取到的图：先空着位置，不露出破图的样子，服务恢复后自己重取。

import { createEffect, on, onCleanup } from "solid-js";
import { reachable, reportUnreachable } from "../api/reach";

/** 须在组件内调用一次 */
export function watchPictures(): void {
    const settled = ({ target, type }: Event) => {
        if (!(target instanceof HTMLImageElement)) return;
        const missed = type === "error";
        target.toggleAttribute("data-missed", missed);
        if (missed) void reportUnreachable();
    };
    // 图片的这两个事件不冒泡，只能在捕获阶段接
    for (const type of ["load", "error"]) {
        document.addEventListener(type, settled, true);
        onCleanup(() => document.removeEventListener(type, settled, true));
    }
    createEffect(
        on(
            reachable,
            (up) => {
                if (!up) return;
                const missed = Array.from(
                    document.querySelectorAll("img[data-missed]"),
                    (image) => [image, image.getAttribute("src")!] as const,
                );
                // 只要还有图挂着这个地址，WebKit 就拿没取到的那一份来答复，不去问服务。
                // 所以先全部摘下，再一一写回
                for (const [image] of missed) image.removeAttribute("src");
                for (const [image, address] of missed)
                    image.setAttribute("src", address);
            },
            { defer: true },
        ),
    );
}
