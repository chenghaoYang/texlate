// 出处旁边给读者看的证据。先在译稿里找引文的前后文；译稿对不上时，引文多半落在表格或
// 公式里，换成原文那一块的截图。

import { api, type Cite } from "../api/client";
import { paperOf, type BlockContext } from "./context";
import { passage, type Passage } from "./passage";

export type Evidence = { passage: Passage } | { image: string };

/** 截图先取回来再用，卡片打开时不会空着一块；取不到时返回空 */
const loaded = (url: string) =>
    new Promise<string | undefined>((resolve) => {
        const image = new Image();
        image.onload = () => resolve(url);
        image.onerror = () => resolve(undefined);
        image.src = url;
    });

export async function evidenceOf(
    context: BlockContext,
    cite: Cite,
): Promise<Evidence | undefined> {
    const task = paperOf(context, cite.paper)?.task_id;
    if (!task) return undefined;
    const found = await passage(task, cite.quote).catch(() => undefined);
    if (found) return { passage: found };
    const image = cite.page
        ? await loaded(api.passageUrl(task, cite.page, cite.quote))
        : undefined;
    return image ? { image } : undefined;
}
