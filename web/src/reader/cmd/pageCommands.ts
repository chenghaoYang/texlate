// pageCommands —— 阅读页交给命令表的动作：换视图、翻页、缩放、同步滚动与查找。
// 菜单栏、命令面板、快捷键和快捷键帮助都从那张表生成。选中文字或跳转之后才有意义的键
// （C、L、退格、Esc）由 keymap.ts 分发，这里只写进帮助。

import type { IconName } from "../../components/Icon";
import { provideCommands, type Command, type KeyHint } from "../../ui/commands";
import type { Mode } from "../chrome/Toolbar";
import type { NavController } from "../state/navController";
import type { ReaderStore } from "../state/readerStore";
import { rc } from "./strings";

const VIEWS: { mode: Mode; icon: IconName; aliases: string[] }[] = [
    { mode: "original", icon: "file", aliases: ["original", "原文"] },
    { mode: "translated", icon: "translate", aliases: ["translation", "译文"] },
    { mode: "split", icon: "columns", aliases: ["split", "bilingual", "双语"] },
    { mode: "reading", icon: "book", aliases: ["reading", "reflow", "阅读"] },
    {
        mode: "insight",
        icon: "sparkle",
        aliases: ["insight", "summary", "解读"],
    },
];

const ZOOMS = [50, 75, 100, 125, 150, 200];

/** 放大或缩小一档。「适合宽度」这类没有数值，从 100% 算起 */
export function zoomStep(zoom: string, by: 1 | -1): string {
    const now = zoom.endsWith("%") ? parseInt(zoom) : 100;
    const next =
        by > 0
            ? (ZOOMS.find((step) => step > now) ?? ZOOMS.at(-1))
            : (ZOOMS.findLast((step) => step < now) ?? ZOOMS[0]);
    return `${next}%`;
}

/** 打开当前这一栏的查找条 */
export function openFind(store: ReaderStore): void {
    const pane = store.handles()[store.active()];
    if (pane && "openFind" in pane) pane.openFind();
}

const READING: KeyHint[] = [
    { keys: ["C"], label: rc.keys.copy },
    { keys: ["L"], label: rc.keys.lookUp },
    { keys: ["⌫"], label: rc.keys.jumpBack },
    { keys: ["⌥←", "⌥→"], label: rc.keys.jumps },
    { keys: [rc.keys.click], label: rc.keys.inspect },
    { keys: [rc.keys.rightClick], label: rc.keys.nativeMenu },
    { keys: ["⎋"], label: rc.keys.leave },
];

/** 按 V 之后才有的一套键，归 cursor.ts */
const SENTENCES: KeyHint[] = [
    { keys: ["V"], label: rc.sentence.start },
    { keys: ["J", "K"], label: rc.sentence.step },
    { keys: ["]", "["], label: rc.sentence.paragraph },
    { keys: ["Home", "End"], label: rc.sentence.ends },
    { keys: ["T"], label: rc.sentence.other },
    { keys: ["↩"], label: rc.sentence.select },
    { keys: ["C"], label: rc.sentence.copy },
    { keys: ["⎋"], label: rc.sentence.stop },
];

/** 须在阅读页组件内调用；ready 为假时（还在翻译、打不开）没有这些命令 */
export function providePageCommands(
    store: ReaderStore,
    nav: NavController,
    ready: () => boolean,
): void {
    const offered = (mode: Mode) =>
        mode === "insight"
            ? store.canInsight()
            : mode !== "reading" || !!store.info()?.reflow;
    const views = (): Command[] =>
        VIEWS.filter(({ mode }) => offered(mode)).map(
            ({ mode, icon, aliases }, at) => ({
                id: `reader-${mode}`,
                label: rc.views[mode],
                icon,
                keys: String(at + 1),
                aliases,
                checked: store.mode() === mode,
                run: () => nav.planModeChange(mode),
            }),
        );

    /** 重排和精读不分页，也不能缩放和查找 */
    const paged = (): Command[] => {
        const disabled = ["reading", "insight"].includes(store.mode());
        const zoom = (by: 1 | -1) => () =>
            nav.applyZoom(zoomStep(store.zoom(), by));
        return [
            {
                id: "reader-find",
                label: rc.find,
                icon: "search",
                keys: "⌘F",
                aliases: ["find", "search"],
                menu: "edit",
                disabled,
                run: () => openFind(store),
            },
            {
                id: "reader-previous",
                label: rc.previous,
                icon: "chevronLeft",
                keys: "[",
                aliases: ["previous page", "翻页"],
                holds: true,
                rare: true,
                menu: "go",
                disabled,
                run: () => nav.stepPage(-1),
            },
            {
                id: "reader-next",
                label: rc.next,
                icon: "chevronRight",
                keys: "]",
                aliases: ["next page", "翻页"],
                holds: true,
                rare: true,
                menu: "go",
                disabled,
                run: () => nav.stepPage(1),
            },
            {
                id: "reader-zoom-in",
                label: rc.zoomIn,
                icon: "zoomIn",
                keys: "⌘+",
                also: ["+"],
                aliases: ["zoom in"],
                rare: true,
                disabled,
                run: zoom(1),
            },
            {
                id: "reader-zoom-out",
                label: rc.zoomOut,
                icon: "zoomOut",
                keys: "⌘-",
                also: ["-"],
                aliases: ["zoom out"],
                rare: true,
                disabled,
                run: zoom(-1),
            },
            {
                id: "reader-fit",
                label: rc.fit,
                icon: "expand",
                keys: "⌘0",
                also: ["0"],
                aliases: ["fit width", "reset"],
                rare: true,
                disabled,
                run: () => nav.applyZoom("page-width"),
            },
        ];
    };

    const sync = (): Command => ({
        id: "reader-sync",
        label: rc.sync,
        icon: "sync",
        keys: "S",
        aliases: ["sync"],
        checked: store.syncing(),
        disabled: store.mode() !== "split",
        run: () => nav.setSync(!store.syncing()),
    });

    provideCommands(() => ({
        title: rc.sentences,
        hints: ready() ? SENTENCES : [],
        commands: [],
    }));
    provideCommands(() => ({
        hints: ready() ? READING : [],
        commands: ready() ? [...views(), sync(), ...paged()] : [],
    }));
}
