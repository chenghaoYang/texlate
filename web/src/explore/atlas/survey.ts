// 一份数据整理好以后各处共用：论文与岛、按相似排列的位置、空白的航线，以及不撞色的岛。

import type { Atlas } from "../../api/client";
import { HUES } from "../../library/shelf";
import { bridgesOf, type Bridge } from "./bridges";
import { readChart, type Chart, type Isle, type Paper } from "./chart";
import { coastOf, extentOf, type Coast } from "./coast";
import { meaning, type Layout } from "./lenses";

export interface Survey {
    chart: Chart;
    /** 按相似排列；地图、四季度小图与邻里关系都以它为准 */
    home: Layout;
    /** 按相似排列、全部论文都在时的海岸 */
    coast: Coast;
    /** 按相似排列时空白的航线 */
    bridges: Bridge[];
}

/** 只剩这些论文时的海岸：岛会缩小，甚至整座没入水下 */
export const coastFor = (
    { chart, home, coast }: Survey,
    present: ReadonlySet<Paper>,
): Coast =>
    present.size === chart.papers.length
        ? coast
        : coastOf(chart, home, present);

/** 两个方向最近的两篇隔这么近就算相邻，以一篇论文撑起的陆地半径计 */
const BESIDE = 3;
/** 色相差不到这么多度，挨在一起时分不清 */
const ALIKE = 30;

const alike = (a: number, b: number): boolean => {
    const turn = Math.abs(a - b) % 360;
    return Math.min(turn, 360 - turn) < ALIKE;
};

/** 同一个大方向拆出来的几座岛，id 只差最后的序号 */
const fieldOf = ({ id }: Isle): string => id.replace(/\.\d+$/, "");

interface Field {
    isles: Isle[];
    papers: Paper[];
    hue: number;
    /** 自动归出来的方向；用户自己的分组先定颜色 */
    auto: boolean;
}

/**
 * 颜色跟着方向走，和别的页面一致。方向比色相多时难免重复：挨着的两个方向撞了色，
 * 小的那个换成离得最远的一种，读的人才不会以为它们同类。
 */
function paintApart({ isles }: Chart, { x, y, reach }: Layout): void {
    const fields = new Map<string, Field>();
    for (const isle of isles) {
        const id = fieldOf(isle);
        const field = fields.get(id) ?? {
            isles: [],
            papers: [],
            hue: isle.hue,
            auto: id.startsWith("auto-"),
        };
        fields.set(id, field);
        field.isles.push(isle);
        field.papers.push(...isle.papers);
    }
    const between = (a: Field, b: Field): number => {
        let least = Infinity;
        for (const { index: i } of a.papers)
            for (const { index: j } of b.papers)
                least = Math.min(least, Math.hypot(x[i] - x[j], y[i] - y[j]));
        return least;
    };
    const settled: Field[] = [];
    const order = [...fields.values()].sort(
        (a, b) =>
            Number(a.auto) - Number(b.auto) ||
            b.papers.length - a.papers.length,
    );
    for (const field of order) {
        /** 最近的同色方向有多远。用户分组的颜色别处也在用，只有完全相同才算 */
        const alone = (hue: number): number =>
            Math.min(
                Infinity,
                ...settled
                    .filter((other) =>
                        field.auto ? alike(other.hue, hue) : other.hue === hue,
                    )
                    .map((other) => between(field, other)),
            );
        if (alone(field.hue) < reach * BESIDE) {
            const far = HUES.map((hue) => ({ hue, far: alone(hue) }));
            field.hue = far.reduce((a, b) => (b.far > a.far ? b : a)).hue;
        }
        for (const isle of field.isles) isle.hue = field.hue;
        settled.push(field);
    }
}

/** 几百篇要算几十毫秒。每做一样停一下，由调用方决定一帧做多少 */
export function* survey(atlas: Atlas, zh: boolean): Generator<void, Survey> {
    const chart = readChart(atlas, zh);
    yield;
    const places = meaning(chart);
    yield;
    paintApart(chart, places);
    const coast = coastOf(chart, places);
    yield;
    // 全图要放得下的是整片陆地，不只是论文点
    const home = { ...places, box: extentOf(coast) ?? places.box };
    const bridges = yield* bridgesOf(chart, home, coast);
    return { chart, home, coast, bridges };
}
