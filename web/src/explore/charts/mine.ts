// 自己的论文库给榜单提供什么：有没有能读的论文，最近读的是哪一篇。

import { currentLang } from "../../i18n";
import { canRead } from "../../library";
import { cardOf } from "../../library/card";
import { entryOf } from "../../library/entries";
import { paperOf } from "../../library/shelf";
import { taskStore } from "../../stores/tasks";
import { shortOf } from "../papers";

/** 论文库里一篇能读的都没有 */
export function isBare(): boolean {
    const { tasks, loaded, loadError } = taskStore.state;
    return loaded && !loadError && !tasks.some(canRead);
}

/** 最近读的一篇叫什么；一篇都没读过时为空 */
export function lastRead(): string {
    const { tasks } = taskStore.state;
    const at = Math.max(0, ...tasks.map((task) => task.last_read_at ?? 0));
    const last = at && tasks.find((task) => task.last_read_at === at);
    if (!last) return "";
    const card = cardOf(entryOf(last, paperOf(last.task_id)));
    const zh = currentLang() === "zh";
    const name = shortOf(card, zh);
    if (card.nick) return name;
    return zh ? `《${name}》` : `“${name}”`;
}
