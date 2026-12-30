// 坐标轴：时间与引用两种排列才有。年份线垫在岛屿下面，刻度字写在地图上沿，写哪些见
// ticks.ts。没有日期的论文那一列另垫一块底，写明「日期不详」，免得读成最早的。

import type { Rect } from "./cells";
import type { Layout } from "./lenses";
import type { Stage } from "./stage";
import { s } from "./strings";
import { marksOf } from "./ticks";

export interface Axes {
    /** 换排列时先收起；点到位后再传入布局 */
    show(layout: Layout | undefined): void;
    follow(room: Rect): void;
}

/** 刻度字离地图上沿多远 */
const RISE = 20;

export function createAxes(
    under: HTMLElement,
    over: HTMLElement,
    stage: Stage,
): Axes {
    let layout: Layout | undefined;
    /** 每个月初一道线、一处字，从早到晚 */
    let months: { month: number; line: HTMLElement; text: HTMLElement }[] = [];
    /** 隔开几行的横线，与它的纵坐标 */
    let rules: { line: HTMLElement; y: number }[] = [];
    let column: { band: HTMLElement; text: HTMLElement } | undefined;

    const make = (host: HTMLElement, tag: string, name: string) => {
        const el = document.createElement(tag);
        el.className = name;
        host.append(el);
        return el;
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
            months = [];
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
                for (let month = scale.first; month < scale.last; month++) {
                    const line = make(under, "i", "atlas-tick is-x");
                    line.classList.toggle("is-year", month % 12 === 0);
                    const text = make(over, "span", "atlas-tick");
                    months.push({ month, line, text });
                }
            rules = (next?.rules ?? []).map((y) => ({
                line: make(under, "i", "atlas-tick is-y"),
                y,
            }));
        },
        follow(room) {
            const { time, undated } = layout ?? {};
            const right = room.x + room.w;
            const ticks = months.flatMap(({ month }) => {
                const x = Math.round(stage.project(time!.x(month), 0)[0]);
                return x > room.x - 1 && x < right - 24 ? { month, x } : [];
            });
            const marks = new Map(
                marksOf(ticks, right).map((mark) => [mark.month, mark]),
            );
            for (const { month, line, text } of months) {
                const mark = marks.get(month);
                flag(line, !!mark);
                flag(text, !!mark);
                if (!mark) continue;
                if (text.textContent !== mark.text)
                    text.textContent = mark.text;
                text.classList.toggle("is-dated", mark.dated);
                line.style.transform = `translateX(${mark.x}px)`;
                text.style.transform = `translate(${mark.x + 6}px, ${room.y - RISE}px)`;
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
