// 时间条的分格与四季度的划分。纯计算。

import type { Isle, Paper } from "./chart";
import type { Span } from "./model";

/** 最多铺这么多个月；更早的并成一格，近几年才不会挤成细线 */
const MOST = 84;
/** 至少铺一年，只有几个月的论文时柱子不会粗得像色块 */
const LEAST = 12;

export interface Bin {
    span: Span;
    papers: Paper[];
}

export interface Strip {
    bins: Bin[];
    /** 第一格是「更早」，好几年并在一起，不是单个月 */
    earlier: boolean;
    /** 单个月最多几篇；「更早」不参与比较，否则别的月份都会矮得看不见 */
    tallest: number;
}

export function stripOf(papers: readonly Paper[], [first, last]: Span): Strip {
    const earlier = last - first >= MOST;
    const start = earlier
        ? Math.ceil((last - MOST + 1) / 12) * 12
        : Math.min(first, last - LEAST + 1);
    const bins: Bin[] = Array.from({ length: last - start + 1 }, (_, i) => ({
        span: [start + i, start + i],
        papers: [],
    }));
    if (earlier) bins.unshift({ span: [first, start - 1], papers: [] });
    for (const paper of papers)
        if (paper.month !== undefined)
            bins[
                Math.max(0, paper.month - start + (earlier ? 1 : 0))
            ].papers.push(paper);
    const months = earlier ? bins.slice(1) : bins;
    return {
        bins,
        earlier,
        tallest: Math.max(1, ...months.map((bin) => bin.papers.length)),
    };
}

/** 某个月在第几格，可以是小数 */
export const binOf = ({ bins, earlier }: Strip, month: number): number => {
    const lead = earlier ? 1 : 0;
    const at = month - bins[lead].span[0];
    return at < 0 ? 0 : Math.min(bins.length - 1, at + lead);
};

export interface Quarter {
    span: Span;
    papers: Paper[];
    /** 这一季论文最多的方向 */
    lead?: { isle: Isle; count: number };
}

/** 到最近一篇为止的四个季度；能比较的不足两个时为空 */
export function quartersOf(
    papers: readonly Paper[],
    isles: readonly Isle[],
    last: number,
): Quarter[] {
    const start = Math.floor(last / 3) * 3;
    const quarters = [3, 2, 1, 0].map((back): Quarter => {
        const from = start - back * 3;
        const span: Span = [from, from + 2];
        const mine = papers.filter(
            ({ month }) =>
                month !== undefined && month >= span[0] && month <= span[1],
        );
        const counts = isles.map((isle) => ({
            isle,
            count: mine.filter((paper) => paper.isle === isle.index).length,
        }));
        const [lead] = counts.sort((a, b) => b.count - a.count);
        return { span, papers: mine, lead: lead?.count ? lead : undefined };
    });
    return quarters.filter((quarter) => quarter.papers.length).length < 2
        ? []
        : quarters;
}
