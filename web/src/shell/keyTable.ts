// keyTable —— 把命令表整理成快捷键帮助：当前页面在前，然后是论文、前往和通用。

import { route, type Route } from "../router";
import { bindingsOf, type CommandSet, type KeyHint } from "../ui/commands";
import { keysText } from "../ui/keys";
import { match, prepare, readQuery } from "./palette/match";
import { EXPLORE, SHELVES } from "./places";
import { sh } from "./strings";

export interface KeyRow extends KeyHint {
    aliases: string[];
}

export interface KeyGroup {
    title: string;
    rows: KeyRow[];
}

const NAMES: Partial<Record<Route["page"], string>> = {
    reader: sh.keys.reading,
    settings: sh.settings,
};
const pageName = (): string =>
    NAMES[route().page] ??
    [...EXPLORE, ...SHELVES].find((place) => place.page === route().page)
        ?.label ??
    sh.keys.general;

/** sets 按响应按键的先后排列：同一个键被前面的占了，后面的那条就按不出来，不列 */
export function keyGroups(sets: CommandSet[]): KeyGroup[] {
    const groups = new Map<string, KeyRow[]>();
    const taken = new Set<string>();
    for (const set of sets) {
        const title = set.title ?? pageName();
        const rows = groups.get(title) ?? [];
        groups.set(title, rows);
        for (const command of set.commands) {
            const keys = bindingsOf(command).filter((key) => !taken.has(key));
            if (!keys.length) continue;
            for (const key of keys) taken.add(key);
            const label = command.label.replace(/…$/, "");
            rows.push({ keys, label, aliases: command.aliases ?? [] });
        }
        for (const hint of set.hints ?? []) rows.push({ ...hint, aliases: [] });
    }
    return [...groups]
        .map(([title, rows]) => ({ title, rows: withoutRepeats(rows) }))
        .filter((group) => group.rows.length);
}

/** 说明里提到的键若已经有命令在用，只留命令那一行，它写的是此刻真正会做的事 */
function withoutRepeats(rows: KeyRow[]): KeyRow[] {
    const seen = new Set<string>();
    return rows.filter((row) => {
        if (row.keys.every((key) => seen.has(key))) return false;
        for (const key of row.keys) seen.add(key);
        return true;
    });
}

/** 符号键怎样用字母打出来 */
const SPELT: Record<string, string> = {
    "⌘": "command cmd",
    "⇧": "shift",
    "⌥": "option alt",
    "⌃": "control ctrl",
    "↩": "return enter",
    "⌫": "delete backspace",
    "⎋": "escape esc",
    "␣": "space",
    "←": "left",
    "→": "right",
    "↑": "up",
    "↓": "down",
};

/** 一种按法的每个键，各带几种叫法 */
const spell = (keys: string): string[] =>
    [...keys].flatMap((key) => [
        key.toLowerCase(),
        ...(SPELT[key]?.split(" ") ?? []),
    ]);

/** 打的是按键：⌘z、cmd z、shift。单个字母要完全一致，免得 s 带出所有 ⇧ 和空格 */
function pressed(typed: string, keys: string): boolean {
    const parts = spell(keys);
    const plain = keysText(keys).toLowerCase();
    return (
        plain === typed ||
        plain.replace(/\s/g, "") === typed.replace(/\s/g, "") ||
        typed
            .split(/[\s+]+/)
            .filter(Boolean)
            .every((word) =>
                parts.some((part) =>
                    word.length > 1 ? part.startsWith(word) : part === word,
                ),
            )
    );
}

export function findKeys(groups: KeyGroup[], typed: string): KeyGroup[] {
    const query = readQuery(typed);
    if (!query.text) return groups;
    const hit = (row: KeyRow) =>
        [row.label, ...row.aliases].some((name) =>
            match(query, prepare(name)),
        ) || row.keys.some((keys) => pressed(query.text, keys));
    return groups
        .map((group) => ({ ...group, rows: group.rows.filter(hit) }))
        .filter((group) => group.rows.length);
}
