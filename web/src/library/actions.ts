// 对论文能做的事，只写这一份：右键菜单、快捷键、命令面板和底部操作条都从这里取，
// 因此名字、快捷键和可用条件处处一致。能撤销的一律直接执行，不弹确认。

import { batch, createSignal } from "solid-js";
import { api, apiErrText, isTerminal } from "../api/client";
import { copyText } from "../blocks/capture";
import { openPaper } from "../explore/papers";
import { navigate } from "../router";
import { settingsStore } from "../stores/settings";
import { taskStore } from "../stores/tasks";
import { toast } from "../stores/toastStore";
import { did } from "../stores/undo";
import type { Command } from "../ui/commands";
import { showMenu, type MenuEntry, type MenuItem } from "../ui/menu";
import { cardOf } from "./card";
import { coverElement, itemOf, readable, type Desk } from "./desk";
import { originalOf, stateOf, titleOf, type Entry } from "./entries";
import { openTranslatedPdf, showDownloads } from "./files";
import { canRerun, engineMenu, remedyOf, rerun, stop } from "./runs";
import { isKept, keep } from "./saved";
import { groupMenu, markRead } from "./shelf";
import { a, s } from "./strings";

type At = MouseEvent | Element;

/** 一次提问最多带这么多篇，与后端一致 */
const ASK_LIMIT = 12;

const keyOf = (entry: Entry) => `task:${entry.task.task_id}`;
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

    const askAbout = (entries: readonly Entry[], question?: string) =>
        navigate({ page: "ask", question, scope: entries.map(keyOf) });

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

    const chooseGroup = (entries: readonly Entry[], at: At) => {
        const anchor = at instanceof Element ? at : itemOf(entries[0].id);
        showMenu(
            at,
            groupMenu(
                entries.map((entry) => entry.task.task_id),
                anchor,
            ),
        );
    };

    /** 按「打开、高频、整理、研究、资料、复制与导出、删除」分段 */
    const parts = (entries: readonly Entry[], at: () => At): Command[][] => {
        const n = entries.length;
        const one = n === 1 ? entries[0] : undefined;
        const task = one?.task;
        const state = one && stateOf(one);
        const canRead = entries.every(readable);
        const explore = !settingsStore.serverMode();
        const kept = entries.every(isKept);
        const finished = entries.every((entry) => entry.paper?.finished);
        const mark = !finished;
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
                ...only(state === "active", {
                    id: "library.stop",
                    label: a.stop,
                    icon: "stop",
                    run: () => void stop(task!),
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
                ...only(explore && canRead, {
                    id: "library.keep",
                    label: s.tags.saved,
                    icon: "bookmark",
                    keys: "S",
                    checked: kept,
                    aliases: ["save", "later", "收藏"],
                    run: () => void keep(entries, !kept),
                }),
                ...only(canRead, {
                    id: "library.read",
                    label: mark ? a.markRead : a.markUnread,
                    icon: "check",
                    keys: "E",
                    run: () =>
                        void markRead(
                            entries.map((entry) => entry.task.task_id),
                            mark,
                        ),
                }),
                {
                    id: "library.group",
                    label: a.moveTo,
                    icon: "folder",
                    keys: "G",
                    submenu: true,
                    aliases: ["group", "move", "移动", "分组", "归类"],
                    run: () => chooseGroup(entries, at()),
                    children: () =>
                        groupMenu(
                            entries.map((entry) => entry.task.task_id),
                            itemOf(entries[0].id),
                        ).flatMap((entry, index) =>
                            typeof entry === "string" || "group" in entry
                                ? []
                                : [{ ...entry, id: `library.group:${index}` }],
                        ),
                },
            ],
            [
                ...only(explore && canRead && one, {
                    id: "library.insight",
                    label: a.insight,
                    icon: "sparkle",
                    aliases: ["insight", "精读", "解读"],
                    run: () => setInsight(one),
                }),
                ...only(explore && canRead && n > 1, {
                    id: "library.compare",
                    label: a.compare(n),
                    icon: "versus",
                    disabled: n > ASK_LIMIT,
                    run: () => askAbout(entries, a.compareQuestion),
                }),
                ...only(explore && canRead, {
                    id: "library.ask",
                    label: a.ask(n),
                    icon: "ask",
                    disabled: n > ASK_LIMIT,
                    aliases: ["ask", "提问"],
                    run: () => askAbout(entries),
                }),
                ...only(explore && canRead && one, {
                    id: "library.atlas",
                    label: a.atlas,
                    icon: "atlas",
                    run: () => navigate({ page: "atlas", focus: keyOf(one!) }),
                }),
            ],
            [
                ...only(one, {
                    id: "library.info",
                    label: a.info,
                    icon: "info",
                    keys: "⌘I",
                    aliases: ["info", "index", "目录", "摘要", "章节"],
                    run: () =>
                        setInfo(info() === one!.id ? undefined : one!.id),
                }),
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
            ],
            [
                ...only(
                    entries.some((entry) => entry.task.arxiv_id),
                    {
                        id: "library.link",
                        label: a.copyLink(n),
                        icon: "link",
                        keys: "⇧⌘C",
                        run: () =>
                            void copyText(
                                entries
                                    .flatMap((entry) =>
                                        entry.task.arxiv_id
                                            ? [
                                                  `https://arxiv.org/abs/${entry.task.arxiv_id}`,
                                              ]
                                            : [],
                                    )
                                    .join("\n"),
                            ),
                    },
                ),
                ...only(one, {
                    id: "library.title",
                    label: a.copyTitle,
                    icon: "copy",
                    rare: true,
                    run: () => void copyText(originalOf(one!) || titleOf(one!)),
                }),
                ...only(canRead && one && task!.kind !== "arxiv_html", {
                    id: "library.pdf",
                    label: a.pdf,
                    icon: "pdf",
                    rare: true,
                    run: () => openTranslatedPdf(task!),
                }),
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

    const menu = (entries: readonly Entry[], at: At): MenuEntry[] =>
        parts(entries, () => at).flatMap((part, index) => [
            ...(index ? (["-"] as const) : []),
            ...part,
        ]);

    return {
        open,
        remove,
        parts,
        menu,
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
