// 每一期看过哪几则故事，按日期分开记，翻过往期再回来也还在。

import { createSignal } from "solid-js";

const KEY = "texlate-today-read";
/** 和服务里留着的期数一样多 */
const KEPT = 60;

type Read = Record<string, string[] | undefined>;

function kept(): Read {
    try {
        const read = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Read;
        return read && typeof read === "object" ? read : {};
    } catch {
        return {};
    }
}

export function createOpened(date: () => string) {
    const [read, setRead] = createSignal(kept());
    const ids = () => read()[date()] ?? [];
    return {
        has: (id: string): boolean => ids().includes(id),
        add(id: string): void {
            if (ids().includes(id)) return;
            const all = { ...read(), [date()]: [...ids(), id] };
            const recent = Object.keys(all).toSorted().slice(-KEPT);
            setRead(Object.fromEntries(recent.map((day) => [day, all[day]])));
            try {
                localStorage.setItem(KEY, JSON.stringify(read()));
            } catch {
                // 存不下时只在这次会话里记得
            }
        },
    };
}
