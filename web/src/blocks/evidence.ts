// 出处旁边给读者看的证据。先看引文在译稿里的前后文和译文；译稿里对不上时，引文多半落在表格
// 或公式里，换成原文那一块的截图。

import { api, type Cite, type PassageContext } from "../api/client";
import { paperOf, type BlockContext } from "./context";

export type Evidence = { passage: PassageContext } | { image: string };

/** 前后文各留引文旁边的这么多字，截在词的边界上 */
const NEARBY = 170;
const tail = (text: string) =>
    text.length > NEARBY
        ? `…${text.slice(-NEARBY).replace(/^\S*\s/, "")}`
        : text;
const head = (text: string) =>
    text.length > NEARBY
        ? `${text.slice(0, NEARBY).replace(/\s\S*$/, "")}…`
        : text;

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
    { paper, page, quote }: Cite,
): Promise<Evidence | undefined> {
    const task = paperOf(context, paper)?.task_id;
    if (!task || !page) return undefined;
    const found = await api
        .passageContext(task, page, quote)
        .catch(() => undefined);
    if (found) {
        const { before, after } = found;
        return {
            passage: { ...found, before: tail(before), after: head(after) },
        };
    }
    const image = await loaded(api.passageUrl(task, page, quote));
    return image ? { image } : undefined;
}
