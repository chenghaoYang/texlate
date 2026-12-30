// menubar —— 把当前可用的命令整理成系统菜单栏的内容。菜单与命令面板、快捷键同源，
// 因此切换页面后菜单跟着变；点菜单等于执行同一条命令。

import { spaced } from "../text/typeset";
import type { Command, CommandSet, MenuPlace } from "../ui/commands";
import { liveKeys } from "../ui/keys";

export interface MenuLine {
    id: string;
    label: string;
    keys: string;
    icon: string;
    checked: boolean;
    disabled: boolean;
    /** 前面有一条分隔线 */
    divided?: boolean;
    /** 论文分组的色相 */
    hue?: number;
    /** 子菜单 */
    items?: MenuLine[];
}

export interface MenuSummary {
    place: MenuPlace;
    /** 写明这一段对谁操作 */
    title?: string;
    items: MenuLine[];
}

/** 「论文」里只放对论文做的事；针对一段对话、一则故事的，和页面自己的命令一起归「显示」 */
const homeOf = (set: CommandSet): MenuPlace =>
    set.papers?.length ? "paper" : "view";

/** 能在菜单里直接展开的下一层 */
const inline = (command: Command): Command[] | undefined => {
    const next = command.submenu ? command.children?.() : undefined;
    return Array.isArray(next) ? next : undefined;
};

function line(command: Command): MenuLine {
    const items = inline(command)?.map(line);
    // 按系统惯例：点了还要接着选的以省略号结尾，直接展开成子菜单的不加
    const name = command.label.replace(/…$/, "");
    return {
        id: command.id,
        label: spaced(
            items ? name : command.children ? `${name}…` : command.label,
        ),
        keys: liveKeys(command.keys) ?? "",
        icon: command.icon ?? "",
        checked: !!command.checked,
        disabled: !!command.disabled,
        hue: command.hue,
        ...(command.divided && { divided: true }),
        ...(items && { items }),
    };
}

/** 同一个编号以最近登记的为准，与快捷键的优先顺序一致。写明对谁操作的几段排在前面 */
export function menuSummary(sets: CommandSet[]): MenuSummary[] {
    const seen = new Set<string>();
    const parts: MenuSummary[] = [];
    for (const set of sets) {
        const home = homeOf(set);
        const byPlace = new Map<MenuPlace, MenuSummary>();
        for (const command of set.commands) {
            const place = command.menu ?? home;
            if (!place || seen.has(command.id)) continue;
            seen.add(command.id);
            let part = byPlace.get(place);
            if (!part) {
                part = { place, items: [] };
                if (place === home && set.subject)
                    part.title = spaced(set.subject);
                byPlace.set(place, part);
            }
            part.items.push(line(command));
        }
        parts.push(...byPlace.values());
    }
    return [
        ...parts.filter((part) => part.title),
        ...parts.filter((part) => !part.title),
    ];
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
