// 对论文能做的事，只写这一份：右键菜单、快捷键、命令面板和底部操作条都从这里取，
// 因此名字、快捷键和可用条件处处一致。能撤销的一律直接执行，不弹确认。

import { batch, createSignal } from "solid-js";
import { api, apiErrText, isTerminal } from "../api/client";
import { openPaper } from "../explore/papers";
import { navigate } from "../router";
import { settingsStore } from "../stores/settings";
import { taskStore } from "../stores/tasks";
import { toast } from "../stores/toastStore";
import { did } from "../stores/undo";
import type { Command } from "../ui/commands";
import { showMenu, type MenuEntry, type MenuItem } from "../ui/menu";
import { cardOf } from "./card";
import { coverElement, readable, type Desk } from "./desk";
import { stateOf, titleOf, type Entry } from "./entries";
import { showDownloads } from "./files";
import {
    ASK_LIMIT,
    askAbout,
    chooseGroup,
    paperCommands,
    type At,
} from "./paperCommands";
import { canRerun, engineMenu, remedyOf, rerun, stop } from "./runs";
import { a } from "./strings";
import { canStudy, study } from "./study";

/** 右键菜单里的各组：打开与细读、标记、整理与带走、删除 */
const USUAL = [
    [
        "library.open",
        "library.peek",
        "library.insight",
        "library.compare",
        "library.ask",
        "library.stop",
        "library.rerun",
    ],
    ["library.keep", "library.read"],
    ["library.group", "library.link"],
    ["library.remove"],
];

const taskIds = (entries: readonly Entry[]) =>
    entries.flatMap((entry) => entry.editions.map((task) => task.task_id));

export function createActions(desk: Desk) {
    const [info, setInfo] = createSignal<string>();
    const [insight, setInsight] = createSignal<Entry>();
    const [editions, setEditions] = createSignal<{
        entry: Entry;
        at: Element;
    }>();

    const open = (entry: Entry) => {
        desk.flush();
        if (readable(entry)) openPaper(cardOf(entry), coverElement(entry.id));
        // 还没译好或没译成的，阅读页会显示进度、日志与原因
        else navigate({ page: "reader", taskId: entry.task.task_id });
    };

    const removable = (entries: readonly Entry[]) =>
        entries.filter((entry) =>
            entry.editions.every((task) => isTerminal(task.status)),
        );

    /** 删除先移到「最近删除」，三十天内都能放回；文件此时一个不动 */
    const remove = async (entries: readonly Entry[]) => {
        const ids = taskIds(removable(entries));
        if (!ids.length) return;
        const write = async (trashed: boolean) => {
            desk.hide(ids, trashed);
            try {
                await api.trash(ids, trashed);
            } catch (cause) {
                desk.hide(ids, !trashed);
                throw cause;
            }
            await taskStore.refresh();
            // 列表已经是新的，不必再替它遮着；没读到新列表时继续遮
            if (!ids.some(taskStore.task)) desk.hide(ids, false);
        };
        const label = a.removed(entries.length, titleOf(entries[0]));
        try {
            await write(true);
        } catch (cause) {
            toast.err(apiErrText(cause));
            return;
        }
        did({
            key: "library:trash",
            label,
            undo: async () => {
                await write(false);
                desk.flash(ids);
            },
            redo: () => write(true),
        });
    };

    /**
     * 能做的全部，按「打开、整理、了解、带走、重译、删除」分段。命令面板、菜单栏
     * 和条目上的「更多」列出全部，右键只列常用的（见 USUAL）。
     */
    const parts = (entries: readonly Entry[], at: () => At): Command[][] => {
        const n = entries.length;
        const one = n === 1 ? entries[0] : undefined;
        const task = one?.task;
        const state = one && stateOf(one);
        const canRead = entries.every(readable);
        const explore = !settingsStore.serverMode();
        const studied = entries.filter(canStudy);
        const common = paperCommands(entries, at);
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
                ...only(one, {
                    id: "library.open",
                    label:
                        state === "active"
                            ? a.openProgress
                            : state === "failed"
                              ? a.openReason
                              : a.open,
                    icon: "bookOpen",
                    keys: "↩",
                    run: () => open(one!),
                }),
                ...only(one, {
                    id: "library.peek",
                    label: a.peek,
                    icon: "eye",
                    keys: "␣",
                    // 还不能读的没有内容可看，改为说明它的情况
                    run: () => (canRead ? desk.peek(one!) : setInfo(one!.id)),
                }),
                ...only(explore && studied.length, {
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
                    run: () => askAbout(entries, a.compareQuestion),
                }),
                ...common.ask,
                ...only(state === "active", {
                    id: "library.stop",
                    label: a.stop,
                    icon: "stop",
                    run: () => void stop(task!),
                }),
            ],
            [...common.keep, ...common.read, ...common.group],
            [
                ...common.atlas,
                ...only(one, {
                    id: "library.info",
                    label: a.info,
                    icon: "info",
                    keys: "⌘I",
                    aliases: ["info", "index", "目录", "摘要", "章节"],
                    run: () =>
                        setInfo(info() === one!.id ? undefined : one!.id),
                }),
            ],
            [
                ...common.link,
                ...common.title,
                ...common.pdf,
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
                ...only(one && one.editions.length > 1, {
                    id: "library.editions",
                    label: a.editions,
                    icon: "stack",
                    run: () =>
                        setEditions({
                            entry: one!,
                            at: coverElement(one!.id) ?? document.body,
                        }),
                }),
                ...only(canRead && task?.arxiv_id, {
                    id: "library.another",
                    label: a.another,
                    icon: "translate",
                    rare: true,
                    run: () =>
                        navigate({ page: "home", arxivId: task!.arxiv_id! }),
                }),
                ...only(task && canRerun(task), {
                    id: "library.rerun",
                    label: a.rerun,
                    icon: "retry",
                    run: () => void rerun(task!),
                }),
                ...only(
                    task && canRerun(task) && !!task.arxiv_id,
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
            [
                {
                    id: "library.remove",
                    label: a.remove(n),
                    icon: "trash",
                    keys: "⌫",
                    danger: true,
                    disabled: removable(entries).length < n,
                    run: () => void remove(entries),
                },
            ],
        ].filter((part) => part.length > 0) as Command[][];
    };

    const lined = (groups: MenuEntry[][]): MenuEntry[] =>
        groups
            .filter((group) => group.length)
            .flatMap((group, index) => (index ? ["-", ...group] : group));
    /** 从按钮弹出的菜单：全部列出 */
    const menu = (entries: readonly Entry[], at: At): MenuEntry[] =>
        lined(parts(entries, () => at));
    /** 右键菜单：只留常用的三组，删除单独在最后 */
    const shortMenu = (entries: readonly Entry[], at: At): MenuEntry[] => {
        const all = new Map(
            parts(entries, () => at)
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
        chooseGroup,
        askAbout,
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
