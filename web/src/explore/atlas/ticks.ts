// 时间刻度：地图上沿写哪些年月、怎样写。月份会被读成左边最近那个年份的，所以那个年份
// 必须就是它自己的。纯计算。

import { s } from "./strings";

/** 一个月初，x 是它在屏幕上的横坐标 */
export interface Tick {
    month: number;
    x: number;
}

export interface Mark extends Tick {
    text: string;
    /** 写明了年份 */
    dated: boolean;
}

/** 右边至少空这么宽才写得下：只写年份的；写月份的，疏一些才不乱；写明年月的 */
const YEAR = 40;
const MONTH = 58;
const DATED = 88;

const isYear = ({ month }: Tick) => month % 12 === 0;

/** ticks 是看得见的各个月初，从早到晚；right 是右边界 */
export function marksOf(ticks: readonly Tick[], right: number): Mark[] {
    const shown: Tick[] = [];
    const put = (tick: Tick, apart: number) => {
        if (shown.every(({ x }) => Math.abs(x - tick.x) >= apart))
            shown.push(tick);
    };
    const years = ticks.filter(isYear);
    // 地方宽的年份论文多，一定要写；其余的见缝插针
    const wide = years.filter(
        ({ x }, i) => (years[i + 1]?.x ?? right) - x >= YEAR,
    );
    for (const tick of [...wide, ...years]) put(tick, YEAR);
    for (const every of [6, 3, 1])
        for (const tick of ticks)
            if (tick.month % every === 0) put(tick, MONTH);
    shown.sort((a, b) => a.x - b.x);

    const marks: Mark[] = [];
    let known: number | undefined;
    for (let i = 0; i < shown.length; i++) {
        const { month, x } = shown[i];
        const [year, m] = [Math.floor(month / 12), month % 12];
        const dated = !m || year !== known;
        if (m && dated) {
            // 一月没写出来的，由头一个月写明是哪一年。写不下时，后面的月份让开，年份不让
            const next = shown[i + 1];
            if (next && !isYear(next) && next.x - x < DATED)
                shown.splice(i + 1, 1);
            if ((shown[i + 1]?.x ?? right) - x < DATED) continue;
        }
        known = year;
        marks.push({
            month,
            x,
            text: !m ? s.year(year) : dated ? s.when(year, m) : s.month(m),
            dated,
        });
    }
    return marks;
}
