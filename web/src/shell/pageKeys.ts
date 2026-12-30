// pageKeys —— 各个页面有哪些快捷键。命令要等页面打开才登记，所以设置里列全部快捷键时，没打开
// 的页面从这里取；? 那张表列的是眼前这一页登记着的命令。两处是否一致，由各页的测试核对，
// 见 test/_keys.ts。

import { s as ask } from "../explore/ask/strings";
import { s as today } from "../explore/today/strings";
import { s as insight } from "../insight/strings";
import { hints } from "../library/hints";
import { a, s as library } from "../library/strings";
import { s as paper } from "../paper/strings";
import * as reader from "../reader/cmd/hints";
import { ty } from "../typography/strings";
import { commandSets, type KeyHint } from "../ui/commands";
import { keyGroups, type KeyGroup } from "./keyTable";
import { sh } from "./strings";

export interface PageKeys {
    title: string;
    /** 由命令响应的 */
    commands: KeyHint[];
    /** 页面自己响应的，如方向键与按住 ⌘ 点按 */
    hints: KeyHint[];
}

const row = (label: string, ...keys: string[]): KeyHint => ({ label, keys });

/** 读长文的地方都有，跟着「Aa」按钮 */
const TEXT_SIZE = [
    row(ty.bigger, "⌘+", "+"),
    row(ty.smaller, "⌘-", "-"),
    row(ty.usualSize, "⌘0", "0"),
];

export const PAGE_KEYS = {
    reader: {
        title: sh.keys.reading,
        commands: [
            ...reader.COMMANDS,
            row(insight.openColumn, "I"),
            row(a.markRead, "E"),
            row(a.moveTo, "G"),
            row(a.copyLink(1), "⇧⌘C"),
        ],
        hints: reader.READING,
    },
    sentences: {
        title: reader.SENTENCES_TITLE,
        commands: [],
        hints: reader.SENTENCES,
    },
    library: {
        title: sh.papers,
        commands: [
            row(library.search, "⌘F"),
            row(a.all, "⌘A"),
            row(library.bigger, "⌘+"),
            row(library.smaller, "⌘-"),
        ],
        hints: hints(),
    },
    today: {
        title: sh.today,
        commands: [
            row(paper.open, "↩"),
            row(paper.peek, "␣"),
            row(paper.save, "S"),
            row(today.previous, "←"),
            row(today.next, "→"),
            row(today.back, "⎋"),
            ...TEXT_SIZE,
        ],
        hints: [],
    },
    ask: {
        title: sh.ask,
        commands: [row(ask.ask, "/"), row(ask.stop, "⌘."), ...TEXT_SIZE],
        hints: [],
    },
} satisfies Record<string, PageKeys>;

/** 全部快捷键。各页都能用的取自此刻的命令表，其余按页面排在后面 */
export function allKeys(): KeyGroup[] {
    const shared = keyGroups(commandSets());
    const everywhere = [sh.keys.general, sh.keys.go].flatMap(
        (title) => shared.find((group) => group.title === title) ?? [],
    );
    const pages = Object.values(PAGE_KEYS).map(
        ({ title, commands, hints }: PageKeys): KeyGroup => ({
            title,
            rows: [...commands, ...hints].map(({ label, keys }) => ({
                label: label.replace(/…$/, ""),
                keys,
                aliases: [],
            })),
        }),
    );
    return [...everywhere, ...pages];
}
