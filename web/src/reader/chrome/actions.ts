// 阅读器里不常用的那些事，只在这里写一遍：「…」菜单、命令面板和菜单栏都从这里取，
// 名字、按键和什么时候能用因此处处一致。

import { createEffect } from "solid-js";
import type { AxOverview } from "../../api/client";
import { follow } from "../../library/files";
import { paperCommands } from "../../library/paperCommands";
import { openKeyHelp } from "../../shell/helpState";
import { readingEntry } from "../../shell/reading";
import type { Command } from "../../ui/commands";
import { showMenu, type MenuEntry, type MenuItem } from "../../ui/menu";
import type { CommandBus } from "../state/commandBus";
import type { NavController } from "../state/navController";
import type { ReaderStore } from "../state/readerStore";
import { bibNote } from "./bibNote";
import type { Drawer, PdfTools } from "./pdfTools";
import { s } from "./strings";

/** 从「…」打开的几个面板 */
export type Panel = "share" | "facts" | "overview";

export interface Chrome {
    store: ReaderStore;
    nav: NavController;
    cmd: CommandBus;
    tools: PdfTools;
    /** alphaXiv 写过这一篇的概述才有 */
    overview(): AxOverview | undefined;
    open(panel: Panel): void;
    /** 「…」键，第二层菜单从它下面弹出 */
    anchor(): Element;
}

const only = (test: unknown, ...commands: Command[]): Command[] =>
    test ? commands : [];

const lined = (groups: MenuItem[][]): MenuEntry[] =>
    groups
        .map((group) => group.filter((item) => !item.disabled))
        .filter((group) => group.length)
        .flatMap((group, at): MenuEntry[] => (at ? ["-", ...group] : group));

/** 须在组件内调用 */
export function readerActions(on: Chrome) {
    const { store, nav, cmd, tools } = on;

    // 有哪些文件可以下载，等第一页显示出来再问，不和 PDF 抢网络
    createEffect(() => {
        if (store.hasPaper() && store.shouldLoadSecondary())
            store.ensureManifest();
    });

    const drawer = (
        name: Drawer,
        icon: Command["icon"],
        ...aliases: string[]
    ): Command => ({
        id: `reader-${name}`,
        label: s[name],
        icon,
        aliases,
        rare: true,
        checked: tools.drawer() === name,
        run: () => tools.toggleDrawer(name),
    });
    /** 工具条上的三样，窄窗口里收进菜单 */
    const rail = () =>
        only(
            tools.visible(),
            drawer("thumbs", "grid", "thumbnails", "pages"),
            drawer("outline", "list", "outline", "contents", "大纲"),
            {
                id: "reader-annotate",
                label: s.annotate,
                icon: "highlight",
                aliases: ["highlight", "annotate", "标注", "高亮"],
                rare: true,
                checked: tools.annotating(),
                run: tools.toggleAnnotating,
            },
        );

    const sides = (): Command[] => {
        const disabled = store.mode() !== "split";
        return only(
            store.hasPaper(),
            {
                id: "reader-sync",
                label: s.sync,
                icon: "sync",
                keys: "S",
                aliases: ["sync"],
                checked: store.syncing(),
                disabled,
                run: () => nav.setSync(!store.syncing()),
            },
            {
                id: "reader-swap",
                label: s.swap,
                icon: "swap",
                aliases: ["swap"],
                rare: true,
                disabled,
                run: () => store.setSwapped((on) => !on),
            },
        );
    };

    const around = () => [
        ...only(
            tools.visible(),
            drawer("bookmarks", "bookmarks", "bookmarks"),
            ...only(
                tools.pane()?.session?.attachments().length,
                drawer("attachments", "paperclip", "attachments"),
            ),
        ),
        ...only(store.hasPaper() && cmd.refsTotal(), {
            id: "reader-references",
            label: s.references(cmd.refsTotal()),
            icon: "bookRefs",
            aliases: ["references", "bibliography", "引用", "文献"],
            menu: "paper",
            run: () => cmd.setRefsOpen(true),
        }),
        ...only(on.overview(), {
            id: "reader-overview",
            label: s.overview,
            icon: "note",
            aliases: ["alphaxiv", "overview", "导读"],
            rare: true,
            menu: "paper",
            run: () => on.open("overview"),
        }),
    ];

    const arxiv = () => {
        const id = store.task()?.arxiv_id;
        return only(id, {
            id: "reader-arxiv",
            label: s.arxiv,
            icon: "external",
            aliases: ["arxiv"],
            rare: true,
            menu: "paper",
            run: () => follow(`https://arxiv.org/abs/${id}`, false),
        });
    };

    const downloads = (): MenuItem[] =>
        store.downloads().map((file) => ({
            label: file.label,
            run: () => {
                follow(file.url, true);
                bibNote(store, file);
            },
        }));
    const files = () => [
        ...only(downloads().length, {
            id: "reader-download",
            label: s.download,
            icon: "download",
            aliases: ["download", "export", "导出"],
            rare: true,
            menu: "file",
            submenu: true,
            children: () =>
                downloads().map((item, at) => ({
                    ...item,
                    id: `reader-download:${at}`,
                })),
            run: () => showMenu(on.anchor(), downloads()),
        }),
        ...tools.annotated().map((side): Command => ({
            id: `reader-annotated-${side}`,
            label: s.annotated[side],
            icon: "highlight",
            aliases: ["annotated", "高亮"],
            menu: "file",
            run: () => tools.saveAnnotated(side),
        })),
        ...only(store.canShare(), {
            id: "reader-share",
            label: s.share,
            icon: "share",
            aliases: ["share"],
            rare: true,
            menu: "file",
            run: () => on.open("share"),
        }),
    ];

    const about = () => [
        ...only(store.task(), {
            id: "reader-facts",
            label: s.facts,
            icon: "info",
            keys: "⌘I",
            aliases: ["info", "usage", "tokens", "用量", "警告"],
            menu: "paper",
            run: () => on.open("facts"),
        }),
        ...only(store.resultStatus(), {
            id: "reader-retry",
            label: s.retry,
            icon: "retry",
            aliases: ["retry"],
            menu: "paper",
            disabled: store.retry.retrying(),
            run: () => void store.retry.run(),
        }),
    ];

    /** 与论文库里相同的几件事 */
    const paper = (): MenuItem[] => {
        const entry = readingEntry();
        if (!entry) return [];
        const can = paperCommands([entry], on.anchor);
        return [
            ...can.read,
            ...can.group,
            // 阅读器里 S 是同步滚动
            ...can.keep.map((item) => ({ ...item, keys: undefined })),
            ...can.ask,
            ...can.link,
        ];
    };

    return {
        /** 登记进命令表的；论文库里也有的那几件由 shell/reading 登记 */
        commands: () => [
            ...sides(),
            ...rail(),
            ...around(),
            ...arxiv(),
            ...files(),
            ...about(),
        ],
        /** 「…」的内容；工具条没地方放时，那三样也在里面 */
        menu: (railHidden: boolean): MenuEntry[] =>
            lined([
                sides(),
                railHidden ? rail() : [],
                around(),
                [...paper(), ...arxiv()],
                files(),
                [
                    ...about(),
                    {
                        label: s.keys,
                        icon: "keyboard",
                        keys: "?",
                        run: openKeyHelp,
                    },
                ],
            ]),
    };
}
