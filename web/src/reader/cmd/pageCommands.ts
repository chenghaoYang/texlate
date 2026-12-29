// pageCommands —— 阅读页交给命令表的动作：换视图、翻页、缩放与查找，连同工具栏「…」里的那些。
// 菜单栏、命令面板、快捷键和快捷键帮助都从那张表生成。选中文字或跳转之后才有意义的键
// （C、L、退格、Esc）由 keymap.ts 分发，这里只写进帮助。

import type { IconName } from "../../components/Icon";
import { provideCommands, type Command, type KeyHint } from "../../ui/commands";
import type { NavController } from "../state/navController";
import type { ReaderStore } from "../state/readerStore";
import type { Mode } from "../state/views";
import { rc } from "./strings";

const VIEWS: Record<Mode, { icon: IconName; aliases: string[] }> = {
    original: { icon: "file", aliases: ["original", "原文"] },
    translated: { icon: "translate", aliases: ["translation", "译文"] },
    split: { icon: "columns", aliases: ["split", "bilingual", "双语"] },
    reading: { icon: "book", aliases: ["reading", "reflow", "阅读"] },
    insight: { icon: "sparkle", aliases: ["insight", "summary", "解读"] },
};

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

/** 须在阅读页组件内调用；more 是「…」里的那些，没有译稿可读时也可能有几样 */
export function providePageCommands(
    store: ReaderStore,
    nav: NavController,
    more: () => Command[],
): void {
    // 还在翻译时也能换着看进度和精读；只剩一个视图就没得换
    const views = (): Command[] =>
        store.views().length < 2
            ? []
            : store.views().map((mode, at) => ({
                  id: `reader-${mode}`,
                  label: rc.views[mode],
                  keys: String(at + 1),
                  ...VIEWS[mode],
                  checked: store.mode() === mode,
                  run: () => nav.planModeChange(mode),
              }));

    /** 重排和精读不分页，也不能缩放和查找 */
    const paged = (): Command[] => {
        const disabled = ["reading", "insight"].includes(store.mode());
        const zoom = (by: 1 | -1) => () => nav.stepZoom(by);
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

    provideCommands(() => ({
        title: rc.sentences,
        hints: store.hasPaper() ? SENTENCES : [],
        commands: [],
    }));
    provideCommands(() => ({
        hints: store.hasPaper() ? READING : [],
        commands: [...views(), ...(store.hasPaper() ? paged() : []), ...more()],
    }));
}
