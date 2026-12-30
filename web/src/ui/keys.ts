// keys —— 一次按键归谁：输入法、输入框、浮层，还是页面。
// 页面自己监听键盘时先问这里，Esc 才会一次只退一层。

import { pick } from "../i18n/pick";
import { preference } from "../theme/preferences";

/** 输入法正在组字。WebKit 在选定候选字的那一下不带 isComposing，只能看 229 */
export const composing = (e: KeyboardEvent): boolean =>
    e.isComposing || e.keyCode === 229;

/** 光标在可以打字的地方 */
export const typing = (target: EventTarget | null): boolean =>
    target instanceof HTMLElement &&
    (target.isContentEditable ||
        /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

/** 提示条也画在浏览器的顶层（popover=manual），但它不占用键盘，不算浮层 */
const OVERLAYS = "dialog[open], [popover='auto']:popover-open, .ui-menu";

/** 有浮层盖在页面上，页面的方向键、空格、单字母键和 Esc 都该让给它 */
export const overlayOpen = (): boolean => !!document.querySelector(OVERLAYS);

/** 展示用写法里有名字的键，写成 KeyboardEvent.key 的样子 */
export const NAMED: Record<string, string> = {
    "↩": "enter",
    "⌫": "backspace",
    "⎋": "escape",
    "␣": " ",
    "←": "arrowleft",
    "→": "arrowright",
    "↑": "arrowup",
    "↓": "arrowdown",
};

const { space } = pick({ space: "空格" }, { space: "Space" });
/** 画在界面上的快捷键。空格与 Esc 的符号没人认得，写成键帽上的字 */
export const keysText = (keys: string): string =>
    keys.replace("␣", space).replace("⎋", "esc");

/** 只按一个字符的快捷键，如 E、?、0。空格、回车、方向键与 Esc 不在此列 */
export const isSingle = (keys: string): boolean =>
    /^⇧?[^⌃⌥⇧⌘]$/.test(keys) && !(keys.at(-1)! in NAMED);

/** 单字符快捷键的开关，关掉后只剩带 ⌘ 或 ⌃ 的 */
export const singleKeys = preference("texlate-single-keys", [
    "on",
    "off",
] as const);

/** 写在菜单和面板里的快捷键。单字符的关掉以后就不写了，按了也没有反应 */
export const liveKeys = (keys: string | undefined): string | undefined =>
    keys && isSingle(keys) && singleKeys.get() === "off" ? undefined : keys;
