// menubar —— 把当前可用的命令整理成系统菜单栏的内容。菜单与命令面板、快捷键同源，
// 因此切换页面后菜单跟着变；点菜单等于执行同一条命令。

import type { Command, CommandSet, MenuPlace } from "../ui/commands";

export interface MenuLine {
    id: string;
    label: string;
    keys: string;
    icon: string;
    checked: boolean;
    disabled: boolean;
    /** 论文分组的色相 */
    hue?: number;
    /** 子菜单 */
    items?: MenuLine[];
}

export interface MenuSummary {
    place: MenuPlace;
    /** 「论文」菜单里写明对谁操作 */
    title?: string;
    items: MenuLine[];
}

const placeOf = (set: CommandSet, command: Command): MenuPlace | false =>
    command.menu ?? (set.subject ? "paper" : "view");

/** 能在菜单里直接展开的下一层 */
const inline = (command: Command): Command[] | undefined => {
    const next = command.submenu ? command.children?.() : undefined;
    return Array.isArray(next) ? next : undefined;
};

function line(command: Command): MenuLine {
    const items = inline(command)?.map(line);
    // 没有展开的下一层要到面板里接着选，按系统惯例加省略号
    const more = command.children && !items && !command.label.endsWith("…");
    return {
        id: command.id,
        label: more ? `${command.label}…` : command.label,
        keys: command.keys ?? "",
        icon: command.icon ?? "",
        checked: !!command.checked,
        disabled: !!command.disabled,
        hue: command.hue,
        ...(items && { items }),
    };
}

/** 同一个编号以最近登记的为准，与快捷键的优先顺序一致 */
export function menuSummary(sets: CommandSet[]): MenuSummary[] {
    const seen = new Set<string>();
    const parts: MenuSummary[] = [];
    for (const set of sets) {
        const byPlace = new Map<MenuPlace, MenuSummary>();
        for (const command of set.commands) {
            const place = placeOf(set, command);
            if (!place || seen.has(command.id)) continue;
            seen.add(command.id);
            let part = byPlace.get(place);
            if (!part) {
                part = { place, items: [] };
                if (place === "paper" && set.subject) part.title = set.subject;
                byPlace.set(place, part);
            }
            part.items.push(line(command));
        }
        parts.push(...byPlace.values());
    }
    return parts;
}

/** 按编号找命令，包括子菜单里的 */
export function findCommand(
    sets: CommandSet[],
    id: string,
): Command | undefined {
    const within = (commands: Command[]): Command | undefined => {
        for (const command of commands) {
            if (command.id === id) return command;
            const found = within(inline(command) ?? []);
            if (found) return found;
        }
        return undefined;
    };
    return within(sets.flatMap((set) => set.commands));
}
