// reading —— 读论文时，命令面板、菜单栏的「论文」和快捷键作用于正在读的这一篇。
// 能做的事与论文库里相同，取自 library/paperCommands。

import { createMemo } from "solid-js";
import { entriesOf, titleOf, type Entry } from "../library/entries";
import { keyOf, paperCommands } from "../library/paperCommands";
import { paperOf } from "../library/shelf";
import { route } from "../router";
import { taskStore } from "../stores/tasks";
import { inParts, provideCommands, type CommandSet } from "../ui/commands";
import { sh } from "./strings";

/** 正在读的那一篇，不在阅读器里时没有 */
export function readingEntry(): Entry | undefined {
    const now = route();
    if (now.page !== "reader") return undefined;
    return entriesOf(taskStore.state.tasks, paperOf).find((entry) =>
        entry.editions.some((edition) => edition.task_id === now.taskId),
    );
}

export function subjectFor(entry: Entry): CommandSet {
    const on = paperCommands([entry], () => document.body);
    return {
        title: sh.keys.paper,
        subject: titleOf(entry),
        papers: [keyOf(entry)],
        commands: inParts([
            [
                ...on.read,
                ...on.group,
                // 阅读器里 S 是左右同步滚动
                ...on.keep.map((command) => ({
                    ...command,
                    keys: undefined,
                })),
            ],
            [...on.ask, ...on.atlas],
            [...on.link, ...on.cite, ...on.title, ...on.pdf, ...on.reveal],
        ]),
    };
}

/** 须在应用根部调用一次，先于各页登记，页面自己有对象时以页面的为准 */
export function provideReadingPaper(): void {
    const set = createMemo<CommandSet>(() => {
        const entry = readingEntry();
        return entry ? subjectFor(entry) : { commands: [] };
    });
    provideCommands(() => set());
}
