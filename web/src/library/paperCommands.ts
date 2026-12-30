// 对论文能做、又不必有论文库页面在场的事。论文库的菜单和快捷键、读论文时的
// 命令面板都从这里取，名字、按键与可用条件因此处处一致。

import { isTerminal } from "../api/client";
import { copyText } from "../blocks/capture";
import { copyCitations } from "../paper/cite";
import { navigate } from "../router";
import { settingsStore } from "../stores/settings";
import type { Command } from "../ui/commands";
import { showMenu } from "../ui/menu";
import { itemOf, readable } from "./desk";
import {
    arxivOf,
    inside,
    originalOf,
    titleOf,
    type Entry,
    type Item,
} from "./entries";
import { hasFinder, openTranslatedPdf, showInFinder } from "./files";
import { createGroup, groupMenu, markRead } from "./filing";
import { isKept, keep } from "./saved";
import { a } from "./strings";

export type At = MouseEvent | Element;

/** 一次提问最多带这么多篇，与后端一致 */
export const ASK_LIMIT = 12;

/** 见 PaperCard.key */
export const keyOf = ({ id, task }: Item): string =>
    task ? `task:${task.task_id}` : id;

export const askAbout = (items: readonly Item[], question?: string): void =>
    navigate({ page: "ask", question, scope: items.map(keyOf) });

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

/**
 * 每项是零或一条命令，零条表示眼下做不了；at 是菜单弹出的地方。归类、标为已读这些要有
 * 译本，选中的里面有还没收进来的就不列。
 */
export function paperCommands(items: readonly Item[], at: () => At) {
    const n = items.length;
    const one = n === 1 ? items[0] : undefined;
    const entries = inside(items);
    const owned = entries.length === n;
    const task = one?.task;
    const ids = entries.map((entry) => entry.task.task_id);
    const canRead = entries.every(readable);
    const explore = !settingsStore.serverMode();
    const kept = items.every(isKept);
    const mark = !entries.every(({ paper }) => paper?.reading === "finished");
    /** 上传的文件没有编号，不算在内 */
    const papers = items.map(arxivOf).filter(Boolean);
    return {
        keep: only(explore && canRead, () => ({
            id: "library.keep",
            label: kept ? a.unkeep : a.keep,
            icon: "bookmark",
            keys: "S",
            // 都没有收进来时没有文件可删，删除键拿掉的就是这个记号
            also: entries.length ? undefined : ["⌫"],
            aliases: ["save", "later", "收藏"],
            run: () => void keep(items, !kept),
        })),
        read: only(owned && canRead, () => ({
            id: "library.read",
            label: mark ? a.markRead : a.markUnread,
            icon: "check",
            keys: "E",
            aliases: ["archive", "done", "归档", "读完"],
            run: () => void markRead(ids, mark),
        })),
        group: only(owned, () => ({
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
            run: () => askAbout(items),
        })),
        atlas: only(explore && canRead && task, () => ({
            id: "library.atlas",
            label: a.atlas,
            icon: "atlas",
            run: () => navigate({ page: "atlas", focus: keyOf(one!) }),
        })),
        link: only(papers.length, () => ({
            id: "library.link",
            label: a.copyLink(papers.length),
            icon: "link",
            keys: "⇧⌘C",
            run: () =>
                void copyText(
                    papers
                        .map((id) => `https://arxiv.org/abs/${id}`)
                        .join("\n"),
                ),
        })),
        cite: only(papers.length, () => ({
            id: "library.cite",
            label: a.copyCitation(papers.length),
            icon: "quote",
            aliases: ["cite", "bibtex", "参考文献"],
            run: () => void copyCitations(papers),
        })),
        reveal: only(task && isTerminal(task.status) && hasFinder(), () => ({
            id: "library.reveal",
            label: a.reveal,
            icon: "folderOpen",
            aliases: ["finder", "folder", "文件夹", "位置"],
            run: () => void showInFinder(task!),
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
