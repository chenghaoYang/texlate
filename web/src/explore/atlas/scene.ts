// 由页面状态推出画面：谁在场、谁退后、画哪些线、写哪些说明。纯计算，不碰画布。

import type { Bridge } from "./bridges";
import { otherEnd, type Chart, type Isle, type Paper, type Tie } from "./chart";
import type { Arc, Scene } from "./stage";
import { s } from "./strings";
import type { Model } from "./model";

const FADED = 0.25;
/** 搜索时没命中的论文 */
const MISSED = 0.15;

export interface Picture {
    scene: Scene;
    /** 有焦点时只标这些论文，值是一句关系说明 */
    only?: Map<Paper, string>;
    /** 与焦点有关的岛 */
    isles?: Set<Isle>;
    /** 写在弧线中点的说明 */
    captions: { from: Paper; to: Paper; text: string }[];
    bridges: Bridge[];
}

/** 接口没有给出说明时，按关系种类写一句 */
export function tieNote(tie: Tie, from: Paper): string {
    if (tie.note) return tie.note;
    if (tie.kind === "cites") return tie.from === from ? s.fromIt : s.toIt;
    return s[tie.kind];
}

const arcOf = (tie: Tie, alpha: number): Arc => {
    const { kind, from, to } = tie;
    const base = { id: `${from.index}>${to.index}`, from, to, alpha };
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

/** bridges 是这种排列下的全部桥；没有就传空 */
export function compose(
    chart: Chart,
    model: Model,
    bridges: readonly Bridge[],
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
        arcs: [],
    };
    for (const { index } of present) scene.present[index] = 1;
    const captions: Picture["captions"] = [];
    let only: Picture["only"];
    let isles: Picture["isles"];
    /** 只留下这些论文，其余退后 */
    const spotlight = (lit: Iterable<Paper>, faded: number) => {
        scene.alpha.fill(faded);
        for (const { index } of lit) scene.alpha[index] = 1;
    };

    // 看单篇或在搜索时不谈空白；两头都有论文在场的桥才有意义
    const shown = bridges.filter(
        ({ gap }) =>
            !chosen.length &&
            !matches &&
            (!choice || (choice.kind === "gap" && choice.gap === gap)) &&
            gap.isles.every((isle) =>
                isle.papers.some((paper) => present.has(paper)),
            ),
    );
    if (choice?.kind === "isle") {
        isles = new Set([choice.isle]);
        spotlight(choice.isle.papers, 0.35);
    }
    if (choice?.kind === "gap") {
        isles = new Set(choice.gap.isles);
        only = new Map(choice.gap.papers.map((paper) => [paper, ""]));
        spotlight(
            choice.gap.isles.flatMap((isle) => isle.papers),
            0.35,
        );
        for (const { index } of choice.gap.papers) scene.ring[index] = 0.6;
    }
    if (chosen.length === 1) {
        const [paper] = chosen;
        const ties = model.ties();
        only = new Map(
            ties.map((tie) => [otherEnd(tie, paper), tieNote(tie, paper)]),
        );
        isles = new Set(
            [paper, ...only.keys()].map(({ isle }) => chart.isles[isle]),
        );
        spotlight([paper, ...only.keys()], FADED);
        scene.arcs = ties.map((tie) => arcOf(tie, 0.72));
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
        scene.arcs = path.map((tie) => arcOf(tie, 0.85));
        for (const tie of path)
            captions.push({
                from: tie.from,
                to: tie.to,
                text: tieNote(tie, tie.from),
            });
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
    for (const { gap, ends, bend } of shown)
        scene.arcs.push({
            id: `gap:${gap.id}`,
            from: ends[0],
            to: ends[1],
            bend,
            style: "dashed",
            width: 2,
            alpha: choice ? 0.8 : 0.42,
            taper: false,
        });
    return { scene, only, isles, captions, bridges: shown };
}
