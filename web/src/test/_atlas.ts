// 星图测试共用的数据：按篇数生成的样例库，每次都一样；以及只写要紧字段的小图。

import { atlasSample } from "../../fixtures/atlasSample";
import type {
    Atlas,
    AtlasCluster,
    AtlasEdge,
    AtlasGap,
    AtlasNode,
    PaperCard,
} from "../api/client";
import { readChart } from "../explore/atlas/chart";
import { survey } from "../explore/atlas/survey";
import { card } from "./_papers";

export const atlasOf = (count: number): Atlas =>
    atlasSample(String(count))!.atlas!;

/** 分段做的事一口气做完，给出结果 */
export function finish<T>(work: Generator<void, T>): T {
    let step = work.next();
    while (!step.done) step = work.next();
    return step.value;
}

/** 给篇数时用那个大小的样例库 */
export const surveyOf = (it: number | Atlas) =>
    finish(survey(typeof it === "number" ? atlasOf(it) : it, true));

type Dot = Partial<AtlasNode> & { card?: Partial<PaperCard> };

interface Sketch {
    /** 键就是题目；没有写星群的都在「甲」，位置缺省是一字排开 */
    papers: Record<string, Dot>;
    /** 键为星群的编号；没有写的星群照论文里出现的先后补上 */
    clusters?: Record<string, Partial<AtlasCluster>>;
    edges?: (Pick<AtlasEdge, "source" | "target"> & Partial<AtlasEdge>)[];
    gaps?: (Pick<AtlasGap, "clusters"> & Partial<AtlasGap>)[];
}

/** 只写与用例有关的字段，其余取平常的值 */
export function sketch({
    papers,
    clusters = {},
    edges = [],
    gaps = [],
}: Sketch): Atlas {
    const nodes = Object.entries(papers).map(
        ([key, { card: _, ...over }], i): AtlasNode => ({
            key,
            kind: "library",
            cluster: "甲",
            x: i,
            y: 0,
            size: 0,
            year: 2026,
            keywords: [],
            ...over,
        }),
    );
    const ids = new Set([
        ...Object.keys(clusters),
        ...nodes.map(({ cluster }) => cluster),
    ]);
    return {
        built_at: 1,
        agent: "",
        model: "",
        nodes,
        clusters: [...ids].map((id) => ({
            id,
            name: id,
            hue: 255,
            keywords: [],
            summary: "",
            ...clusters[id],
        })),
        papers: Object.fromEntries(
            Object.entries(papers).map(([key, dot]) => [
                key,
                card(key, dot.card),
            ]),
        ),
        edges: edges.map((edge) => ({
            kind: "similar",
            weight: 0.5,
            note: "",
            evidence: [],
            ...edge,
        })),
        gaps: gaps.map((gap, i) => ({
            id: `g${i + 1}`,
            title: "",
            text: "",
            question: "",
            papers: [],
            evidence: [],
            ...gap,
        })),
    };
}

export const chartOf = (it: Sketch) => readChart(sketch(it), true);
