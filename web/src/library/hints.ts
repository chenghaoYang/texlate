// 快捷键帮助里列出的按法：清单和侧栏分组自己处理的，以及选中论文之后才成为命令的。

import type { KeyHint } from "../ui/commands";
import { a } from "./strings";

export const hints = (): KeyHint[] => [
    { keys: ["←", "→", "↑", "↓"], label: a.walk },
    { keys: ["⇧↑", "⇧↓", `⇧ ${a.click}`], label: a.extend },
    { keys: [`⌘ ${a.click}`], label: a.add },
    { keys: [a.drag], label: a.box },
    { keys: ["X"], label: a.toggle },
    { keys: ["Esc"], label: a.clear },
    { keys: ["↩"], label: a.open },
    { keys: ["␣"], label: a.peek },
    { keys: ["S"], label: a.keep },
    { keys: ["E"], label: a.markRead },
    { keys: ["G"], label: a.moveTo },
    { keys: ["⇧⌘C"], label: a.copyLink(1) },
    { keys: ["⌘I"], label: a.info },
    { keys: ["⌫", "⌘⌫"], label: a.remove(1) },
    { keys: ["⌥↑", "⌥↓"], label: a.orderGroup },
    { keys: ["F2"], label: a.renameGroup },
];
