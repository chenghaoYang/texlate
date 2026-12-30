// 袋子里谁插在哪一格。面板开着的时候各在原处，调多调少不会互相换位；固定的挪到最前面，
// 移除的先沉下去再让出位置，撤销后回到原来那一格。

import { createComputed, createMemo, createSignal, on } from "solid-js";
import { interests, type Direction } from "./directions";

/** 沉下去要这么久，毫秒；与 interests.css 里的一致 */
const SINK = 240;

export interface Seats {
    /** 从左到右，包括正在沉下去的 */
    list(): Direction[];
    /** 已经移除，正沉下去 */
    gone(direction: Direction): boolean;
}

export function createSeats(): Seats {
    /** 第一次见到时的先后，移除后也记着 */
    const places = new Map<string, number>();
    const placeOf = ({ key }: Direction) => {
        if (!places.has(key)) places.set(key, places.size);
        return places.get(key)!;
    };
    const [sinking, setSinking] = createSignal<readonly Direction[]>([]);
    createComputed(
        on(
            () => [...interests.list],
            (now, before = []) => {
                const keys = new Set(now.map(({ key }) => key));
                const away = ({ key }: Direction) => !keys.has(key);
                const left = before.filter(away);
                // 沉到一半又撤销的，原来那一张让给刚回来的
                setSinking((list) => [...list.filter(away), ...left]);
                if (!left.length) return;
                window.setTimeout(
                    () =>
                        setSinking((list) =>
                            list.filter((one) => !left.includes(one)),
                        ),
                    SINK,
                );
            },
        ),
    );
    return {
        list: createMemo(() => {
            const all = [...interests.list, ...sinking()];
            // 先按来的先后记下。排序时比较谁先谁后，次序不一定
            all.forEach(placeOf);
            return all.toSorted(
                (a, b) => +b.pinned - +a.pinned || placeOf(a) - placeOf(b),
            );
        }),
        gone: (direction) => sinking().includes(direction),
    };
}
