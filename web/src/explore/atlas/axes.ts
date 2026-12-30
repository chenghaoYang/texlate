// 坐标轴：时间与引用两种排列才有。年份线垫在岛屿下面，刻度字写在地图上沿；放大时年份之间
// 逐渐补出季度和月份。没有日期的论文那一列另垫一块底，写明「日期不详」，免得读成最早的。

import type { Rect } from "./cells";
import type { Layout } from "./lenses";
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
    month: number;
}

/** 相邻刻度至少隔这么宽才写得下；写明年月的更宽 */
const APART = 58;
const WIDE = 88;
/** 刻度字离地图上沿多远 */
const RISE = 20;

export function createAxes(
    under: HTMLElement,
    over: HTMLElement,
    stage: Stage,
): Axes {
    let layout: Layout | undefined;
    let ticks: Tick[] = [];
    /** 隔开几行的横线，与它的纵坐标 */
    let rules: { line: HTMLElement; y: number }[] = [];
    let column: { band: HTMLElement; text: HTMLElement } | undefined;

    const make = (host: HTMLElement, tag: string, name: string) => {
        const el = document.createElement(tag);
        el.className = name;
        host.append(el);
        return el;
    };
    const tickOf = (month: number): Tick => {
        const m = month % 12;
        const rank = m === 0 ? 0 : m === 6 ? 1 : m % 3 === 0 ? 2 : 3;
        const line = make(under, "i", "atlas-tick is-x");
        line.dataset.rank = String(Math.min(rank, 1));
        return { rank, line, text: make(over, "span", "atlas-tick"), month };
    };
    /** lead 是最左边那个：总写明年份，放大到看不见一月时也读得出是哪一年 */
    const name = ({ rank, text, month }: Tick, lead: boolean) => {
        const [year, m] = [Math.floor(month / 12), month % 12];
        const words = !rank
            ? s.year(year)
            : lead
              ? s.when(year, m)
              : s.month(m);
        if (text.textContent !== words) text.textContent = words;
        text.dataset.rank = rank && !lead ? "1" : "0";
    };
    /** 只有状态变了才碰页面 */
    const flag = (el: HTMLElement, on: boolean) => {
        const now = on ? "1" : "0";
        if (el.dataset.on !== now) el.dataset.on = now;
    };

    return {
        show(next) {
            layout = next;
            under.replaceChildren();
            over.replaceChildren();
            over.classList.toggle("has-rows", !!next?.rows);
            ticks = [];
            rules = [];
            column = undefined;
            if (next?.undated) {
                column = {
                    band: make(under, "i", "atlas-undated"),
                    text: make(over, "span", "atlas-tick is-undated"),
                };
                column.text.textContent = s.undated;
            }
            const scale = next?.time;
            if (scale)
                for (let month = scale.first; month < scale.last; month++)
                    ticks.push(tickOf(month));
            ticks.sort((a, b) => a.rank - b.rank);
            rules = (next?.rules ?? []).map((y) => ({
                line: make(under, "i", "atlas-tick is-y"),
                y,
            }));
        },
        follow(room) {
            const { time, undated } = layout ?? {};
            const right = room.x + room.w;
            /** 写得下的刻度，各在哪里 */
            const shown: { tick: Tick; x: number }[] = [];
            for (const tick of ticks) {
                const x = Math.round(stage.project(time!.x(tick.month), 0)[0]);
                if (
                    x > room.x - 1 &&
                    x < right - 24 &&
                    shown.every((other) => Math.abs(other.x - x) >= APART)
                )
                    shown.push({ tick, x });
            }
            shown.sort((a, b) => a.x - b.x);
            // 最左边的要写年份，比别的宽：右边挨着的让开，右边正好是年份就不必写它
            const [lead, next] = shown;
            if (lead?.tick.rank && next && next.x - lead.x < WIDE)
                shown.splice(next.tick.rank ? 1 : 0, 1);
            const places = new Map(shown.map(({ tick, x }) => [tick, x]));
            for (const tick of ticks) {
                const x = places.get(tick);
                const { line, text } = tick;
                flag(line, x !== undefined);
                flag(text, x !== undefined);
                if (x === undefined) continue;
                name(tick, tick === shown[0].tick);
                line.style.transform = `translateX(${x}px)`;
                text.style.transform = `translate(${x + 6}px, ${room.y - RISE}px)`;
            }
            for (const { line, y } of rules) {
                const at = Math.round(stage.project(0, y)[1]);
                flag(line, at > room.y && at < room.y + room.h);
                line.style.transform = `translateY(${at}px)`;
            }
            if (!column || !undated) return;
            const [a] = stage.project(undated[0], 0);
            const [b] = stage.project(undated[1], 0);
            const on = b > room.x + 24 && a < right;
            flag(column.band, on);
            flag(column.text, on);
            column.band.style.width = `${Math.round(b - a)}px`;
            column.band.style.transform = `translateX(${Math.round(a)}px)`;
            column.text.style.transform = `translate(${Math.round((a + b) / 2)}px, ${room.y - RISE}px) translateX(-50%)`;
        },
    };
}
