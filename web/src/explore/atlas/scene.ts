// 由页面状态推出画面：谁在场、谁退后、画哪些线、写哪些说明。纯计算，不碰画布。

import type { Bridge } from "./bridges";
import { landNear, type Coast } from "./coast";
import {
    otherEnd,
    type Chart,
    type Gap,
    type Isle,
    type Paper,
    type Tie,
} from "./chart";
import type { Line, Scene } from "./stage";
import { s } from "./strings";
import type { Model } from "./model";

const FADED = 0.25;
/** 搜索时没命中的论文 */
const MISSED = 0.15;

export interface Picture {
    scene: Scene;
    /** 名字一定要写出来的几篇：选中的，或支撑这处空白的 */
    named: readonly Paper[];
    /** 有焦点时只标这些论文，值是一句关系说明 */
    only?: Map<Paper, string>;
    /** 正看着一两篇：先写它们和邻里的题目，岛名让开。别的时候岛名非写不可 */
    close: boolean;
    /** 与焦点有关的岛 */
    isles?: Set<Isle>;
    /** 镜头已经为它们摆好，名字都写在此刻看得见的地方；搜索时镜头没有动过 */
    framed: boolean;
    /** 画出来的关系；text 写在弧线最高处 */
    arcs: { from: Paper; to: Paper; text?: string }[];
    bridges: Bridge[];
    coast: Coast;
}

/** 按关系的种类写一句，站在 from 这一头说 */
const tieKind = ({ kind, ...tie }: Tie, from: Paper): string =>
    kind === "cites" ? (tie.from === from ? s.fromIt : s.toIt) : s[kind];

export const tieNote = (tie: Tie, from: Paper): string =>
    tie.note || tieKind(tie, from);

/** 列在这篇名下时，引用只留原句：谁引用谁，那一组的标题已经说了 */
export const tieWhy = (tie: Tie, from: Paper): string =>
    (tie.kind === "cites" && /“.+”/s.exec(tie.note)?.[0]) || tieNote(tie, from);

/** 地图上写得下的一句，不带句号；接口给的说明太长时只说是哪种关系 */
const BRIEF = 18;
export const tieBrief = (tie: Tie, from: Paper): string => {
    const [first] = tie.note.split(/[；;。]|\.$/, 1);
    return first && first.length <= BRIEF ? first : tieKind(tie, from);
};

const lineOf = (tie: Tie, alpha: number): Line => {
    const { kind, from, to } = tie;
    const base = { id: `${from.index}>${to.index}`, way: { from, to }, alpha };
    if (kind === "cocited")
        return { ...base, style: "dashed", width: 1.5, taper: false };
    if (kind === "similar")
        return { ...base, style: "dotted", width: 2.4, taper: false };
    return {
        ...base,
        style: "solid",
        width: kind === "cites" ? 1.8 : 2.4,
        taper: true,
    };
};

/** 航线从问号中心量起，长的一头至少这么长才画，像素；再短只是问号边上的一点毛刺 */
const STUB = 28;

/** 一处空白的航线叫什么，悬停时据此让它变深 */
export const gapLine = (gap: Gap): string => `gap:${gap.id}`;

/** 筛掉一些论文以后，岸退到这么远以外就算不在了；世界坐标 */
const EBB = 0.05;

/** bridges 是这种排列下的全部航线，没有就传空；coast 是此刻的海岸 */
export function compose(
    chart: Chart,
    model: Model,
    bridges: readonly Bridge[],
    coast: Coast,
): Picture {
    const count = chart.papers.length;
    const present = model.present();
    const choice = model.choice();
    const chosen = model.chosen();
    const matches = model.matches();
    const scene: Scene = {
        present: new Float32Array(count),
        alpha: new Float32Array(count).fill(1),
        ring: new Float32Array(count),
        lifted: [],
        dim: 0,
        lines: [],
    };
    for (const { index } of present) scene.present[index] = 1;
    let arcs: Picture["arcs"] = [];
    let named: Picture["named"] = chosen;
    let only: Picture["only"];
    let isles: Picture["isles"];
    /** 只留下这些论文，其余退后 */
    const spotlight = (lit: Iterable<Paper>, faded: number) => {
        scene.alpha.fill(faded);
        for (const { index } of lit) scene.alpha[index] = 1;
    };

    // 看单篇或在搜索时不谈空白；两头的岸都还在，航线才有处可去
    const shown = bridges.filter(
        ({ gap, path }) =>
            !chosen.length &&
            !matches &&
            (!choice || (choice.kind === "gap" && choice.gap === gap)) &&
            (present.size === count ||
                [path[0], path.at(-1)!].every((end, i) =>
                    landNear(coast, gap.isles[i].index, end, EBB),
                )),
    );
    if (choice?.kind === "isle") {
        isles = new Set([choice.isle]);
        spotlight(choice.isle.papers, 0.35);
    }
    if (choice?.kind === "gap") {
        isles = new Set(choice.gap.isles);
        named = choice.gap.papers.filter((paper) => present.has(paper));
        only = new Map(named.map((paper) => [paper, ""]));
        spotlight(named, 0.35);
        for (const isle of isles)
            for (const { index } of isle.papers)
                scene.alpha[index] = Math.max(scene.alpha[index], 0.6);
        for (const { index } of named) scene.ring[index] = 0.6;
    }
    if (chosen.length === 1) {
        const [paper] = chosen;
        const ties = model.ties();
        only = new Map(
            ties.map((tie) => [otherEnd(tie, paper), tieBrief(tie, paper)]),
        );
        arcs = ties.map(({ from, to }) => ({ from, to }));
        isles = new Set(
            [paper, ...only.keys()].map(({ isle }) => chart.isles[isle]),
        );
        spotlight([paper, ...only.keys()], FADED);
        scene.lines = ties.map((tie) => lineOf(tie, 0.72));
        scene.dim = 0.5;
    }
    if (chosen.length === 2) {
        const path = model.path() ?? [];
        const stops = path.flatMap(({ from, to }) => [from, to]);
        only = new Map(stops.map((paper) => [paper, ""]));
        isles = new Set(
            [...chosen, ...stops].map(({ isle }) => chart.isles[isle]),
        );
        spotlight([...chosen, ...stops], FADED);
        scene.lines = path.map((tie) => lineOf(tie, 0.85));
        arcs = path.map((tie) => ({
            from: tie.from,
            to: tie.to,
            text: tie.kind === "cites" ? s.citing : tieBrief(tie, tie.from),
        }));
        scene.dim = 0.5;
    }
    if (chosen.length > 2) spotlight(chosen, 0.4);
    for (const { index } of chosen) scene.ring[index] = 1;
    if (matches) {
        only = new Map(matches.slice(0, 40).map((paper) => [paper, ""]));
        spotlight([...matches, ...chosen], MISSED);
        isles = new Set(matches.map(({ isle }) => chart.isles[isle]));
        scene.dim = 0.5;
    }
    if (isles && scene.dim === 0) scene.dim = 0.6;
    if (isles) scene.lifted = [...isles].map(({ index }) => index);
    for (const { gap, path, leg } of shown)
        scene.lines.push({
            id: gapLine(gap),
            way: { path },
            from: STUB / leg,
            style: "dashed",
            width: 2,
            alpha: choice ? 0.8 : 0.42,
            taper: false,
        });
    return {
        scene,
        named,
        only,
        close: chosen.length === 1 || chosen.length === 2,
        isles,
        framed: !!isles && !matches,
        arcs,
        bridges: shown,
        coast,
    };
}
