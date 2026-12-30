// 星图的数据：把接口给的论文、星群、关系与空白整理成用下标互相引用的结构，
// 之后的布局、绘制与查找都不再按键查表。

import type {
    Atlas,
    AtlasEdge,
    AtlasNode,
    Cite,
    PaperCard,
} from "../../api/client";
import { shortOf, titleOf } from "../papers";

export type Kind = AtlasNode["kind"];
export const KINDS: readonly Kind[] = ["library", "cited", "candidate"];

export interface Paper {
    index: number;
    key: string;
    kind: Kind;
    isle: number;
    /** 后端给的相似度坐标 */
    x: number;
    y: number;
    /** 被库内几篇论文引用 */
    cited: number;
    /** 公元零年起的月数；年份不详时缺省 */
    month?: number;
    keywords: string[];
    card: PaperCard;
    title: string;
    /** 放不下全名时怎么称呼：有名字用名字，没有就是题目里能单独看懂的一截 */
    short: string;
    /** 大家叫惯、题目里却没有写到的名字，如 CLIP；写题目时要一起写，才认得出是同一篇 */
    alias: string;
    /** 点的半径最大画多大，像素；见 dotSize */
    r: number;
}

/**
 * 点画多大，像素：自己的论文连白边 17 起，没收进来的 8 到 12，所以先看到的总是自己的。
 * 两种都随被引篇数变大，share 是占全图最多那篇的几成
 */
export const dotSize = (kind: Kind, share: number): number =>
    (kind === "library" ? 8.5 : 4) + 2 * Math.sqrt(share);

export interface Isle {
    index: number;
    id: string;
    /** 全名；大方向拆成几座时写作「方向 · 主题」 */
    name: string;
    /** 地图上写的短名：拆出来的岛只写自己的主题 */
    label: string;
    /** 所属的大方向；没有拆开的为空 */
    field: string;
    /** 别的岛也叫这个短名，要连大方向一起写才分得清 */
    twin: boolean;
    /** 单独提到它时怎么叫：短名分得清就用短名，否则用全名 */
    call: string;
    summary: string;
    hue: number;
    keywords: string[];
    /** 按代表性从高到低 */
    papers: Paper[];
}

export interface Tie {
    kind: AtlasEdge["kind"];
    weight: number;
    note: string;
    /** note 依据的原句 */
    evidence: Cite[];
    /** 引用与标注有方向，由 from 指向 to；共引与相似没有 */
    from: Paper;
    to: Paper;
}

export interface Gap {
    id: string;
    title: string;
    text: string;
    question: string;
    isles: [Isle, Isle];
    /** 支撑这处空白的论文 */
    papers: Paper[];
}

export interface Chart {
    papers: Paper[];
    isles: Isle[];
    gaps: Gap[];
    /** 每篇论文的关系，从强到弱 */
    ties: Tie[][];
    /** 库外的论文收入以后键会变，用原来的 arxiv: 键照样找得到 */
    paper(key: string): Paper | undefined;
    isle(id: string): Isle | undefined;
}

/** 接口里的小数年份精确到两位，补回舍去的那一点再取整 */
const monthOf = (node: AtlasNode, card: PaperCard): number | undefined => {
    const [, year, month] = /^(\d{4})-(\d{2})/.exec(card.published) ?? [];
    if (year) return Number(year) * 12 + Number(month) - 1;
    return node.year === null ? undefined : Math.floor(node.year * 12 + 0.061);
};

const RANK: Record<Kind, number> = { library: 0, cited: 1, candidate: 2 };

/** 代表性：库内优先，再看被引，再看新旧；标签取舍与列表都按它 */
export const byStanding = (a: Paper, b: Paper): number =>
    RANK[a.kind] - RANK[b.kind] ||
    b.cited - a.cited ||
    (b.month ?? 0) - (a.month ?? 0) ||
    a.index - b.index;

/** 后端把拆出来的岛写作「方向 · 主题」 */
const JOINT = " · ";

export function readChart(atlas: Atlas, zh: boolean): Chart {
    const all: Isle[] = atlas.clusters.map((cluster, index) => {
        const at = cluster.name.indexOf(JOINT);
        return {
            ...cluster,
            index,
            label: cluster.name.slice(at < 0 ? 0 : at + JOINT.length),
            field: cluster.name.slice(0, Math.max(0, at)),
            twin: false,
            call: "",
            papers: [],
        };
    });
    const home = new Map(all.map((isle) => [isle.id, isle]));
    const byKey = new Map<string, Paper>();
    for (const node of atlas.nodes) {
        const card = atlas.papers[node.key];
        const isle = home.get(node.cluster);
        if (!card || !isle || byKey.has(node.key)) continue;
        const title = titleOf(card, zh);
        const paper: Paper = {
            index: byKey.size,
            key: node.key,
            kind: node.kind,
            isle: 0,
            x: node.x,
            y: node.y,
            cited: node.size,
            month: monthOf(node, card),
            keywords: node.keywords,
            card,
            title,
            short: shortOf(card, zh),
            alias: title.toLowerCase().includes(card.nick.toLowerCase())
                ? ""
                : card.nick,
            r: 0,
        };
        byKey.set(node.key, paper);
        isle.papers.push(paper);
    }
    // 没有论文的星群不占岛
    const isles = all.filter((isle) => isle.papers.length);
    isles.forEach((isle, index) => {
        isle.index = index;
        isle.twin = isles.some(
            (other) => other !== isle && other.label === isle.label,
        );
        isle.call = isle.twin ? isle.name : isle.label;
        isle.papers.sort(byStanding);
        for (const paper of isle.papers) paper.isle = index;
    });
    const papers = [...byKey.values()];
    const most = Math.max(1, ...papers.map((paper) => paper.cited));
    for (const paper of papers)
        paper.r = dotSize(paper.kind, paper.cited / most);
    const ties: Tie[][] = papers.map(() => []);
    for (const { source, target, ...edge } of atlas.edges) {
        const from = byKey.get(source);
        const to = byKey.get(target);
        if (!from || !to || from === to) continue;
        const tie = { ...edge, from, to };
        ties[from.index].push(tie);
        ties[to.index].push(tie);
    }
    for (const list of ties) list.sort((a, b) => b.weight - a.weight);
    const isleById = (id: string) => isles.find((isle) => isle.id === id);
    const outside = new Map(
        papers.map((paper) => [`arxiv:${paper.card.arxiv_id}`, paper]),
    );
    const gaps = atlas.gaps.flatMap((gap): Gap[] => {
        const [a, b] = gap.clusters.map(isleById);
        if (!a || !b) return [];
        const { id, title, text, question } = gap;
        const papers = gap.papers.flatMap((key) => byKey.get(key) ?? []);
        return [{ id, title, text, question, isles: [a, b], papers }];
    });
    return {
        papers,
        isles,
        gaps,
        ties,
        paper: (key) => byKey.get(key) ?? outside.get(key),
        isle: isleById,
    };
}

/** 写全一篇用的大字与小字。题目里没有大家叫惯的名字时，名字用大字，题目写在下面 */
export const headOf = ({ alias, title }: Paper): [string, string] =>
    alias ? [alias, title] : [title, ""];

export const otherEnd = (tie: Tie, paper: Paper): Paper =>
    tie.from === paper ? tie.to : tie.from;

/** 两篇论文之间最短的一串关系；同样长时走更强的边。没有联系时返回 undefined */
export function route(chart: Chart, from: Paper, to: Paper): Tie[] | undefined {
    const cost = new Float64Array(chart.papers.length).fill(Infinity);
    const via: Tie[] = [];
    const open = new Set([from]);
    cost[from.index] = 0;
    while (open.size) {
        let at = to;
        for (const paper of open)
            if (cost[paper.index] < cost[at.index]) at = paper;
        if (at === to) break;
        open.delete(at);
        for (const tie of chart.ties[at.index]) {
            const next = otherEnd(tie, at);
            // 每条边的代价在 1 到 1.3 之间：先求步数少，再求关系强
            const total = cost[at.index] + 1.3 - 0.3 * tie.weight;
            if (total >= cost[next.index]) continue;
            cost[next.index] = total;
            via[next.index] = tie;
            open.add(next);
        }
    }
    if (!Number.isFinite(cost[to.index])) return undefined;
    const path: Tie[] = [];
    for (let at = to; at !== from; at = otherEnd(path[0], at))
        path.unshift(via[at.index]);
    return path;
}
