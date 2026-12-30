// hints —— 阅读页有哪些按键，写给快捷键一览看。这里只有文案，设置页也从这里取，
// 不会把阅读器本身带进去。

import type { KeyHint } from "../../ui/commands";
import { s } from "../chrome/strings";
import { rc } from "./strings";

/** 命令表里的那些，见 pageCommands.ts 与 chrome/actions.ts。视图的次序与那里一致 */
export const COMMANDS: KeyHint[] = [
    ...Object.values(rc.views).map((label, at) => ({
        keys: [String(at + 1)],
        label,
    })),
    { keys: ["S"], label: s.sync },
    { keys: ["⌘F", "/"], label: rc.find },
    { keys: ["["], label: rc.previous },
    { keys: ["]"], label: rc.next },
    { keys: ["⌘+", "+"], label: rc.zoomIn },
    { keys: ["⌘-", "-"], label: rc.zoomOut },
    { keys: ["⌘0", "0"], label: rc.fit },
    { keys: ["⌘I"], label: s.facts },
];

/** 选中文字或跳转之后才有意义的，由 keymap.ts 分发 */
export const READING: KeyHint[] = [
    { keys: ["C"], label: rc.keys.copy },
    { keys: ["L"], label: rc.keys.lookUp },
    { keys: ["⌫"], label: rc.keys.jumpBack },
    { keys: ["⌥←", "⌥→"], label: rc.keys.jumps },
    { keys: [rc.keys.click], label: rc.keys.open },
    { keys: [rc.keys.altClick], label: rc.keys.copyTex },
    { keys: [rc.keys.cmdClick], label: rc.keys.inspect },
    { keys: [rc.keys.rightClick], label: rc.keys.nativeMenu },
    { keys: ["⎋"], label: rc.keys.leave },
];

/** 按 V 之后才有的一套键，归 cursor.ts，单独成一组 */
export const SENTENCES_TITLE = rc.sentences;
export const SENTENCES: KeyHint[] = [
    { keys: ["V"], label: rc.sentence.start },
    { keys: ["J", "K"], label: rc.sentence.step },
    { keys: ["]", "["], label: rc.sentence.paragraph },
    { keys: ["Home", "End"], label: rc.sentence.ends },
    { keys: ["T"], label: rc.sentence.other },
    { keys: ["↩"], label: rc.sentence.select },
    { keys: ["C"], label: rc.sentence.copy },
    { keys: ["⎋"], label: rc.sentence.stop },
];
