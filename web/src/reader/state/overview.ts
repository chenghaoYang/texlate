// alphaXiv 有没有写过这一篇的概述。多数新论文没有，菜单里只在有的时候才列出来。

import { createEffect, createSignal, on, onCleanup } from "solid-js";
import { api, type AxOverview } from "../../api/client";

/** 打开论文之后先让它自己加载，过一会儿再问 */
const SETTLE = 1500;

/** 须在组件内调用。查到了才有值；没写过、还没查到、查不到都一样 */
export function createOverview(arxivId: () => string | null | undefined) {
    const [found, setFound] = createSignal<AxOverview>();
    createEffect(
        on(arxivId, (id) => {
            setFound(undefined);
            if (!id) return;
            let gone = false;
            const timer = window.setTimeout(() => {
                void api.discoverOverview(id).then(
                    (overview) => {
                        if (!gone && overview.available) setFound(overview);
                    },
                    () => undefined,
                );
            }, SETTLE);
            onCleanup(() => {
                gone = true;
                window.clearTimeout(timer);
            });
        }),
    );
    return found;
}
