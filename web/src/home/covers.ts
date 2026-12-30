// 译好的稿子真正的首页。图先取到手再翻面，翻过来的就是内容，不是一张白纸。

import { createSignal, untrack } from "solid-js";
import type { TaskSnapshot } from "../api/client";
import { isDocKind } from "../taskFiles";

export type Side = "original" | "translation";

/** 这一面首页图的地址；还没译好时为空，Word 与 EPUB 没有首页图 */
export const coverUrl = (task: TaskSnapshot | undefined, side: Side): string =>
    task?.published_rev && !isDocKind(task.kind)
        ? `/api/task/${encodeURIComponent(task.task_id)}/cover?rev=${task.published_rev}&side=${side === "original" ? "en" : "zh"}&px=900`
        : "";

const [held, setHeld] = createSignal<ReadonlySet<string>>(new Set());

/** 图已经在手里，放上去就能看 */
export const isHeld = (url: string): boolean => held().has(url);

/** 取图，全部有了结果才一起算数，两页纸才会一先一后地翻。取不到的那面留着原来的内容 */
export async function fetchCovers(urls: readonly string[]): Promise<void> {
    const wanted = urls.filter((url) => url && !untrack(held).has(url));
    if (!wanted.length) return;
    const got = await Promise.all(
        wanted.map(async (url) => {
            const image = new Image();
            image.src = url;
            return image.decode().then(
                () => url,
                () => "",
            );
        }),
    );
    setHeld((all) => new Set([...all, ...got.filter(Boolean)]));
}
