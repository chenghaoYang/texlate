// 今天看过哪几则故事。只记当天的，换一期就从头开始。

import { createEffect, createSignal, on } from "solid-js";

const KEY = "texlate-today-opened";

interface Record {
    date: string;
    ids: string[];
}

function read(date: string): string[] {
    try {
        const kept = JSON.parse(
            localStorage.getItem(KEY) ?? "null",
        ) as Record | null;
        return kept?.date === date && Array.isArray(kept.ids) ? kept.ids : [];
    } catch {
        return [];
    }
}

export function createOpened(date: () => string) {
    const [ids, setIds] = createSignal<string[]>([]);
    createEffect(on(date, (now) => setIds(read(now))));
    return {
        has: (id: string): boolean => ids().includes(id),
        add(id: string): void {
            if (ids().includes(id)) return;
            setIds([...ids(), id]);
            try {
                localStorage.setItem(
                    KEY,
                    JSON.stringify({ date: date(), ids: ids() }),
                );
            } catch {
                // 存不下时只在这次会话里记得
            }
        },
    };
}
