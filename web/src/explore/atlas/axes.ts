// 坐标轴：时间与引用两种排列才有。细线垫在岛屿下面，刻度字贴在地图边上；
// 放大时年份之间逐渐补出季度和月份。

import type { Layout } from "./lenses";
import type { Rect } from "./cells";
import type { Stage } from "./stage";
import { s } from "./strings";

export interface Axes {
    /** 换排列时先收起；点到位后再传入布局 */
    show(layout: Layout | undefined): void;
    follow(room: Rect): void;
}

interface Tick {
    /** 0 为年，数字越大越次要 */
    rank: number;
    line: HTMLElement;
    text: HTMLElement;
    /** 画布上的位置 */
    at(): number;
}

/** 相邻刻度至少隔这么宽才写得下 */
const APART = 58;

export function createAxes(
    under: HTMLElement,
    over: HTMLElement,
    stage: Stage,
): Axes {
    let across: Tick[] = [];
    let up: Tick[] = [];

    const make = (
        axis: "x" | "y",
        rank: number,
        label: string,
        at: () => number,
    ): Tick => {
        const line = document.createElement("i");
        const text = document.createElement("span");
        line.className = text.className = `atlas-tick is-${axis}`;
        line.dataset.rank = text.dataset.rank = String(Math.min(rank, 1));
        text.textContent = label;
        under.append(line);
        over.append(text);
        return { rank, line, text, at };
    };
    const put = (tick: Tick, on: boolean, transform: string, side: string) => {
        const flag = on ? "1" : "0";
        if (tick.line.dataset.on !== flag)
            tick.line.dataset.on = tick.text.dataset.on = flag;
        if (!on) return;
        tick.line.style.transform = transform;
        tick.text.style.transform = side;
    };

    return {
        show(layout) {
            under.replaceChildren();
            over.replaceChildren();
            across = [];
            up = [];
            const scale = layout?.time;
            if (!scale) return;
            for (let month = scale.first; month < scale.last; month++) {
                const m = month % 12;
                const rank = m === 0 ? 0 : m === 6 ? 1 : m % 3 === 0 ? 2 : 3;
                across.push(
                    make(
                        "x",
                        rank,
                        rank ? s.month(m) : s.year(month / 12),
                        () => stage.project(scale.x(month), 0)[0],
                    ),
                );
            }
            // 不满一年时没有一月，至少让第一个月写出年份
            if (!across.some((tick) => !tick.rank) && across[0]) {
                across[0].rank = 0;
                across[0].text.textContent = s.when(
                    Math.floor(scale.first / 12),
                    scale.first % 12,
                );
            }
            across.sort((a, b) => a.rank - b.rank);
            for (const { count, y } of layout.counts ?? [])
                up.push(
                    make(
                        "y",
                        count ? 1 : 0,
                        s.citedLine(count),
                        () => stage.project(0, y)[1],
                    ),
                );
        },
        follow(room) {
            const used: number[] = [];
            for (const tick of across) {
                const x = Math.round(tick.at());
                const on =
                    x > room.x &&
                    x < room.x + room.w - 24 &&
                    used.every((other) => Math.abs(other - x) >= APART);
                if (on) used.push(x);
                put(
                    tick,
                    on,
                    `translateX(${x}px)`,
                    `translate(${x + 6}px, ${room.y}px)`,
                );
            }
            for (const tick of up) {
                const y = Math.round(tick.at());
                const on = y > room.y + 24 && y < room.y + room.h;
                put(
                    tick,
                    on,
                    `translateY(${y}px)`,
                    `translate(${room.x + 4}px, ${tick.rank ? y - 18 : y + 4}px)`,
                );
            }
        },
    };
}
