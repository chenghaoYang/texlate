// 对论文能做的事，只写这一份：右键菜单、快捷键、命令面板和底部操作条都从这里取，
// 因此名字、快捷键和可用条件处处一致。能撤销的一律直接执行，不弹确认。

import { batch, createSignal } from "solid-js";
import { isTerminal } from "../api/client";
import { canonStrip } from "../arxivId";
import { openPaper, translatePaper } from "../explore/papers";
import { navigate } from "../router";
import { handPapers } from "../shell/inbox";
import { settingsStore } from "../stores/settings";
import { toast } from "../stores/toastStore";
import type { Command } from "../ui/commands";
import { showMenu, type MenuEntry, type MenuItem } from "../ui/menu";
import { cardOf } from "./card";
import { coverElement, readable, type Desk } from "./desk";
import {
    inside,
    stateOf,
    titleOf,
    type Entry,
    type Item,
    type Outside,
} from "./entries";
import { showDownloads } from "./files";
import { ASK_LIMIT, askAbout, paperCommands, type At } from "./paperCommands";
import { troubleOf } from "./progress";
import {
    canRerun,
    engineMenu,
    remedyOf,
    rerun,
    stop,
    worthRerun,
} from "./runs";
import { keep } from "./saved";
import { a } from "./strings";
import { canStudy, study } from "./study";
import { discard } from "./trash";

/** 右键菜单里的各组：打开与细读、标记、整理与带走、删除 */
const USUAL = [
    [
        "library.open",
        "library.peek",
        "library.translate",
        "library.insight",
        "library.compare",
        "library.ask",
        "library.stop",
        "library.rerun",
        "library.key",
    ],
    ["library.keep", "library.read"],
    ["library.group", "library.link", "library.cite", "library.reveal"],
    ["library.remove"],
];

/** 还在翻译的不能删，要先停下来 */
const removable = (entries: readonly Entry[]) =>
    entries.filter((entry) =>
        entry.editions.every((task) => isTerminal(task.status)),
    );

/** 去翻译页，这几篇已经摆好，等人按开始 */
function translate(papers: readonly Outside[]): void {
    if (papers.length === 1) translatePaper(papers[0].card);
    else handPapers(papers.map(({ card }) => card));
}

export function createActions(desk: Desk) {
    const [info, setInfo] = createSignal<string>();
    const [insight, setInsight] = createSignal<Entry>();
    const [editions, setEditions] = createSignal<{
        entry: Entry;
        at: Element;
    }>();

    const open = (item: Item) => {
        desk.flush();
        if (!item.task) desk.peek(item);
        else if (readable(item)) openPaper(cardOf(item), coverElement(item.id));
        // 还没译好或没译成的，阅读页会显示进度、日志与原因
        else navigate({ page: "reader", taskId: item.task.task_id });
    };

    /**
     * 移到「最近删除」。选中的里面有还在翻译的，那几篇留下。还没收进来的没有文件可删，
     * 移出「稍后读」；两种混在一起时说不清要删什么，不动。
     */
    const remove = (items: readonly Item[]) => {
        const entries = inside(items);
        if (!entries.length) return void keep(items, false);
        if (entries.length < items.length) return;
        const ready = removable(entries);
        if (ready.length)
            void discard(
                ready.flatMap((entry) => entry.editions),
                ready.length,
                titleOf(ready[0]),
            );
        else toast.err(a.stopFirst, { key: "stopFirst" });
    };

    /**
     * 能做的全部，按「打开、整理、了解、带走、重译、删除」分段。命令面板、菜单栏
     * 和条目上的「更多」列出全部，右键只列常用的（见 USUAL）。
     */
    const parts = (items: readonly Item[], at: () => At): Command[][] => {
        const n = items.length;
        const entries = inside(items);
        const owned = entries.length === n;
        const outside = items.filter((item): item is Outside => !item.task);
        const one = n === 1 ? items[0] : undefined;
        const entry = one && entries[0];
        const task = entry?.task;
        const state = entry && stateOf(entry);
        const canRead = entries.every(readable);
        const explore = !settingsStore.serverMode();
        const studied = entries.filter(canStudy);
        const doomed = removable(entries).length;
        const tasks = entries.map(({ task }) => task);
        const active = tasks.filter(({ status }) => !isTerminal(status));
        /** 单独一篇时，原样再来多半没用的也给，由人决定；几篇里只算有可能译成的 */
        const again = tasks.filter(one ? canRerun : worthRerun);
        const locked = tasks.find((task) => troubleOf(task)?.remedy === "key");
        const unlock = locked && (one || explore) && remedyOf(locked);
        const common = paperCommands(items, at);
        const only = (test: unknown, ...commands: Command[]): Command[] =>
            test ? commands : [];
        const nested = (
            command: Omit<Command, "run" | "children">,
            items: () => MenuItem[],
        ): Command => ({
            ...command,
            submenu: true,
            run: () => showMenu(at(), items()),
            children: () =>
                items().map((item, index) => ({
                    ...item,
                    id: `${command.id}:${index}`,
                })),
        });
        return [
            [
                ...only(entry, {
                    id: "library.open",
                    label:
                        state === "active"
                            ? a.openProgress
                            : state === "failed"
                              ? a.openReason
                              : a.open,
                    icon: "bookOpen",
                    keys: "↩",
                    run: () => open(entry!),
                }),
                ...only(one, {
                    id: "library.peek",
                    label: a.peek,
                    icon: "eye",
                    keys: "␣",
                    also: entry ? undefined : ["↩"],
                    // 还不能读的没有内容可看，改为说明它的情况
                    run: () => (canRead ? desk.peek(one!) : setInfo(one!.id)),
                }),
                ...only(outside.length, {
                    id: "library.translate",
                    label: a.translate(outside.length, n),
                    icon: "translate",
                    run: () => translate(outside),
                }),
                ...only(explore && owned && studied.length, {
                    id: "library.insight",
                    label: a.insight(studied.length),
                    icon: "sparkle",
                    aliases: ["insight", "精读", "解读"],
                    run: () => void study(studied, setInsight),
                }),
                ...only(explore && canRead && n > 1, {
                    id: "library.compare",
                    label: a.compare(n),
                    icon: "versus",
                    disabled: n > ASK_LIMIT,
                    run: () => askAbout(items, a.compareQuestion),
                }),
                ...common.ask,
                ...only(active.length, {
                    id: "library.stop",
                    label: a.stop(active.length, n),
                    icon: "stop",
                    run: () => void stop(active),
                }),
                ...only(again.length, {
                    id: "library.rerun",
                    label: a.rerun(again.length, n),
                    icon: "retry",
                    // 都能读了，只是有几段没译成，很少需要
                    rare: canRead,
                    run: () => void rerun(again),
                }),
                ...(unlock
                    ? [
                          {
                              id: "library.key",
                              label: unlock.label,
                              icon: "settings" as const,
                              run: () => unlock.run(document.body),
                          },
                      ]
                    : []),
            ],
            [...common.keep, ...common.read, ...common.group],
            [
                ...common.atlas,
                ...only(entry, {
                    id: "library.info",
                    label: a.info,
                    icon: "info",
                    keys: "⌘I",
                    aliases: ["info", "index", "目录", "摘要", "章节"],
                    run: () =>
                        setInfo(info() === entry!.id ? undefined : entry!.id),
                }),
            ],
            [
                ...common.link,
                ...common.cite,
                ...common.title,
                ...common.pdf,
                ...common.reveal,
                ...only(task && isTerminal(task.status) && state !== "failed", {
                    id: "library.files",
                    label: a.files,
                    icon: "download",
                    rare: true,
                    aliases: ["download", "导出", "分享包"],
                    run: () => void showDownloads(task!, at()),
                }),
            ],
            [
                ...only(entry && entry.editions.length > 1, {
                    id: "library.editions",
                    label: a.editions,
                    icon: "stack",
                    run: () =>
                        setEditions({
                            entry: entry!,
                            at: coverElement(entry!.id) ?? document.body,
                        }),
                }),
                ...only(canRead && task?.arxiv_id, {
                    id: "library.another",
                    label: a.another,
                    icon: "translate",
                    rare: true,
                    run: () =>
                        navigate({
                            page: "home",
                            // 不带版本号：译最新的，想译别的版本到那里再选
                            arxivId: canonStrip(task!.arxiv_id!).base,
                        }),
                }),
                // 没有译过的谈不上换引擎
                ...only(
                    one &&
                        again.length &&
                        task!.status !== "needs_auth" &&
                        task!.arxiv_id,
                    nested(
                        {
                            id: "library.engine",
                            label: a.rerunWith,
                            icon: "tune",
                            rare: true,
                        },
                        () => engineMenu(task!),
                    ),
                ),
            ],
            only(owned, {
                id: "library.remove",
                label: a.remove(doomed || n),
                icon: "trash",
                keys: "⌫",
                danger: true,
                disabled: !doomed,
                run: () => remove(entries),
            }),
        ].filter((part) => part.length > 0) as Command[][];
    };

    const lined = (groups: MenuEntry[][]): MenuEntry[] =>
        groups
            .filter((group) => group.length)
            .flatMap((group, index) => (index ? ["-", ...group] : group));
    /** 从按钮弹出的菜单：全部列出 */
    const menu = (items: readonly Item[], at: At): MenuEntry[] =>
        lined(parts(items, () => at));
    /** 右键菜单：只留常用的三组，删除单独在最后 */
    const shortMenu = (items: readonly Item[], at: At): MenuEntry[] => {
        const all = new Map(
            parts(items, () => at)
                .flat()
                .map((command) => [command.id, command]),
        );
        return lined(
            USUAL.map((ids) => ids.flatMap((id) => all.get(id) ?? [])),
        );
    };

    return {
        open,
        remove,
        parts,
        menu,
        shortMenu,
        remedy: (entry: Entry) => remedyOf(entry.task),
        info,
        setInfo,
        insight,
        setInsight,
        editions,
        setEditions,
        closeAll: () =>
            batch(() => {
                setInfo(undefined);
                setInsight(undefined);
                setEditions(undefined);
            }),
    };
}
export type Actions = ReturnType<typeof createActions>;
