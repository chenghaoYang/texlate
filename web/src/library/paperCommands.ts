// 对论文能做、又不必有论文库页面在场的事。论文库的菜单和快捷键、读论文时的
// 命令面板都从这里取，名字、按键与可用条件因此处处一致。

import { copyText } from "../blocks/capture";
import { navigate } from "../router";
import { settingsStore } from "../stores/settings";
import type { Command } from "../ui/commands";
import { showMenu } from "../ui/menu";
import { itemOf, readable } from "./desk";
import { originalOf, titleOf, type Entry } from "./entries";
import { openTranslatedPdf } from "./files";
import { isKept, keep } from "./saved";
import { createGroup, groupMenu, markRead } from "./shelf";
import { a } from "./strings";

export type At = MouseEvent | Element;

/** 一次提问最多带这么多篇，与后端一致 */
export const ASK_LIMIT = 12;

/** 见 PaperCard.key */
export const keyOf = (entry: Entry): string => `task:${entry.task.task_id}`;

export const askAbout = (entries: readonly Entry[], question?: string): void =>
    navigate({ page: "ask", question, scope: entries.map(keyOf) });

export function chooseGroup(entries: readonly Entry[], at: At): void {
    const anchor = at instanceof Element ? at : itemOf(entries[0].id);
    showMenu(
        at,
        groupMenu(
            entries.map((entry) => entry.task.task_id),
            anchor,
        ),
    );
}

const only = (test: unknown, command: () => Command): Command[] =>
    test ? [command()] : [];

/** 每项是零或一条命令，零条表示眼下做不了；at 是菜单弹出的地方 */
export function paperCommands(entries: readonly Entry[], at: () => At) {
    const n = entries.length;
    const one = n === 1 ? entries[0] : undefined;
    const task = one?.task;
    const ids = entries.map((entry) => entry.task.task_id);
    const canRead = entries.every(readable);
    const explore = !settingsStore.serverMode();
    const kept = entries.every(isKept);
    const mark = !entries.every((entry) => entry.paper?.finished);
    const links = entries.flatMap(({ task }) =>
        task.arxiv_id ? [`https://arxiv.org/abs/${task.arxiv_id}`] : [],
    );
    return {
        keep: only(explore && canRead, () => ({
            id: "library.keep",
            label: kept ? a.unkeep : a.keep,
            icon: "bookmark",
            keys: "S",
            aliases: ["save", "later", "收藏"],
            run: () => void keep(entries, !kept),
        })),
        read: only(canRead, () => ({
            id: "library.read",
            label: mark ? a.markRead : a.markUnread,
            icon: "check",
            keys: "E",
            aliases: ["archive", "done", "归档", "读完"],
            run: () => void markRead(ids, mark),
        })),
        group: only(true, () => ({
            id: "library.group",
            label: a.moveTo,
            icon: "folder",
            keys: "G",
            submenu: true,
            aliases: ["group", "move", "移动", "分组", "归类"],
            run: () => chooseGroup(entries, at()),
            children: () =>
                groupMenu(ids, itemOf(entries[0].id)).flatMap(
                    (item, index, all) =>
                        typeof item === "string" || "group" in item
                            ? []
                            : [
                                  {
                                      ...item,
                                      id: `library.group:${item.label}`,
                                      divided: all[index - 1] === "-",
                                  },
                              ],
                ),
            otherwise: (name) => ({
                id: "library.group:new",
                label: a.newGroup(name),
                icon: "folderPlus",
                run: () => void createGroup(name, ids),
            }),
        })),
        ask: only(explore && canRead, () => ({
            id: "library.ask",
            label: a.ask(n),
            icon: "ask",
            disabled: n > ASK_LIMIT,
            aliases: ["ask", "提问"],
            run: () => askAbout(entries),
        })),
        atlas: only(explore && canRead && one, () => ({
            id: "library.atlas",
            label: a.atlas,
            icon: "atlas",
            run: () => navigate({ page: "atlas", focus: keyOf(one!) }),
        })),
        link: only(links.length, () => ({
            id: "library.link",
            label: a.copyLink(n),
            icon: "link",
            keys: "⇧⌘C",
            run: () => void copyText(links.join("\n")),
        })),
        title: only(one, () => ({
            id: "library.title",
            label: a.copyTitle,
            icon: "copy",
            rare: true,
            run: () => void copyText(originalOf(one!) || titleOf(one!)),
        })),
        pdf: only(canRead && task && task.kind !== "arxiv_html", () => ({
            id: "library.pdf",
            label: a.pdf,
            icon: "pdf",
            rare: true,
            run: () => openTranslatedPdf(task!),
        })),
    } satisfies Record<string, Command[]>;
}
