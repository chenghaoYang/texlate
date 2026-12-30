// 命令表 —— 命令面板、快捷键、菜单栏与快捷键帮助的唯一来源。
// 页面或组件用 provideCommands 登记，卸载时自动撤下；后登记的优先响应按键。

import { createSignal, onCleanup } from "solid-js";
import {
    composing,
    isSingle,
    NAMED,
    overlayOpen,
    singleKeys,
    typing,
} from "./keys";
import type { MenuItem } from "./menu";

/** 命令在系统菜单栏里的位置。new 是「文件」最前面的一段，新建一类的命令挨着放 */
export type MenuPlace =
    "app" | "new" | "file" | "edit" | "view" | "go" | "paper" | "help";

export interface Command extends MenuItem {
    id: string;
    /** 搜索时也匹配的叫法，如「归档」「archive」 */
    aliases?: string[];
    /** 不常用的命令，同分时排在后面 */
    rare?: boolean;
    /** 效果相同的另外几种按法。菜单和面板里只写 keys，帮助里都写 */
    also?: string[];
    /** 按住不放时连续执行，如翻页和撤销；其余的按住只算一次 */
    holds?: boolean;
    /** 归到菜单栏的哪一项。缺省时对论文做的归「论文」，其余归「显示」；false 表示只在面板里 */
    menu?: MenuPlace | false;
    /** 菜单栏里在它前面画一条分隔线，由 inParts 写上 */
    divided?: boolean;
    /** 有下一层时返回那一层的命令，面板原地换列表，不再执行 run */
    children?(): Command[] | Promise<Command[]>;
    /** 下一层是现成的短名单，菜单栏里直接展开成子菜单。会取数据的不要设 */
    submenu?: boolean;
    /** 在下一层打了字却没有相同的一项时，末尾多给这一条，如用这些字新建分组 */
    otherwise?(typed: string): Command;
}

/** 写进快捷键帮助、却不是命令的按键，如方向键与 ⌘ 单击。几种按法并列时各占一项 */
export interface KeyHint {
    keys: string[];
    label: string;
}

export interface CommandSet {
    /** 这组命令作用的对象，如论文标题；有对象时面板从它开始 */
    subject?: string;
    /** 对象是论文时它们的键（见 PaperCard.key）；从面板提问时只看这几篇 */
    papers?: string[];
    /** 在快捷键帮助里的小标题，没写的归到当前页面名下 */
    title?: string;
    hints?: KeyHint[];
    commands: Command[];
}

/** 把分好段的命令接成一列。命令面板照列，菜单栏在每段之间画分隔线 */
export const inParts = (parts: readonly Command[][]): Command[] =>
    parts
        .filter((part) => part.length)
        .flatMap(([first, ...rest], index) =>
            index ? [{ ...first, divided: true }, ...rest] : [first, ...rest],
        );

const [sets, setSets] = createSignal<(() => CommandSet)[]>([]);

/** 须在组件内调用；set 是响应式的，状态变化后面板与菜单随之更新 */
export function provideCommands(set: () => CommandSet): void {
    setSets((list) => [...list, set]);
    onCleanup(() => setSets((list) => list.filter((item) => item !== set)));
}

/** 当前可用的全部命令组，最近登记的在前 */
export const commandSets = (): CommandSet[] =>
    sets()
        .map((set) => set())
        .reverse();

/** 命令面板开着时有值；at 是直接进入的那一层 */
const [palette, setPalette] = createSignal<{ at?: Command }>();
export { palette };
export const openPalette = (at?: Command): void => void setPalette({ at });
export const closePalette = (): void => void setPalette(undefined);

/** 快捷键、菜单栏和按钮都从这里执行：有下一层的命令改为打开面板的那一层 */
export function invoke(command: Command): void {
    if (command.disabled) return;
    // 面板开着时从别处来了命令：先收起，焦点回到页面再执行
    if (palette() && command.id !== "palette") closePalette();
    if (command.children) openPalette(command);
    else command.run();
}

/** 一条命令的全部按法，写在菜单里的那种在前 */
export const bindingsOf = (command: Command): string[] =>
    [command.keys ?? "", ...(command.also ?? [])].filter(Boolean);

/** 按键是否等于展示用写法，如 ⇧⌘Z、E、⌘↩ */
export function matches(e: KeyboardEvent, keys: string): boolean {
    const held = /^[⌃⌥⇧⌘]*/.exec(keys)?.[0] ?? "";
    const rest = keys.slice(held.length);
    const key = NAMED[rest] ?? rest.toLowerCase();
    // 标点本身就可能要按住 Shift 才能打出，不比较这一位
    const shifted = /^[a-z0-9]$/.test(key) || key.length > 1;
    return (
        // 放大写作 ⌘+，按的往往是同一个键上的 =
        (e.key.toLowerCase() === key || (key === "+" && e.key === "=")) &&
        e.metaKey === held.includes("⌘") &&
        e.ctrlKey === held.includes("⌃") &&
        e.altKey === held.includes("⌥") &&
        (!shifted || e.shiftKey === held.includes("⇧"))
    );
}

/** 光标在文字里时，编辑类组合键留给输入框 */
const EDITING = /^⇧?⌘[ACVXZ]$/;

/** 焦点在按钮或链接上时，回车与空格是「按下它」 */
const presses = (e: KeyboardEvent): boolean =>
    /^(Enter| )$/.test(e.key) &&
    !(e.metaKey || e.ctrlKey) &&
    e.target instanceof Element &&
    !!e.target.closest("a[href], button, summary, [role='button']");

/** 挂在应用根部一次 */
export function bindCommandKeys(): void {
    const onKey = (e: KeyboardEvent) => {
        if (composing(e)) {
            // 用 Esc 取消候选词时，浏览器会顺手关掉开着的对话框
            if (e.key === "Escape") e.preventDefault();
            return;
        }
        if (e.defaultPrevented || presses(e)) return;
        const inText = typing(e.target);
        const covered = overlayOpen();
        for (const set of commandSets())
            for (const command of set.commands) {
                if (command.disabled) continue;
                const keys = bindingsOf(command).find((keys) =>
                    matches(e, keys),
                );
                if (!keys) continue;
                const chord = keys.includes("⌘") || keys.includes("⌃");
                if (inText && (!chord || EDITING.test(keys))) return;
                if (!chord && covered) return;
                if (isSingle(keys) && singleKeys.get() === "off") return;
                e.preventDefault();
                if (e.repeat && !command.holds) return;
                invoke(command);
                return;
            }
    };
    window.addEventListener("keydown", onKey);
    onCleanup(() => window.removeEventListener("keydown", onKey));
}
