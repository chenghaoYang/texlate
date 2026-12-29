// 还没有数据时的插画：几座没有名字的小岛，画法与真的地图相同。

import { createEffect } from "solid-js";
import { interfacePaper } from "../../theme/preferences";
import { readChart } from "./chart";
import { meaning } from "./lenses";
import { readLook } from "./look";
import { drawSmall } from "./small";

/** 每座岛：色相、中心与论文数 */
const ISLES = [
    [255, 0, 0, 12],
    [45, 2.5, 0.8, 9],
    [165, 1.3, -1.5, 7],
    [145, -1.7, 1.2, 8],
    [295, -2, -1, 6],
] as const;

function sample() {
    const nodes = ISLES.flatMap(([, x, y, count], isle) =>
        Array.from({ length: count }, (_, i) => ({
            key: `${isle}-${i}`,
            cluster: String(isle),
            // 向日葵排法：均匀又不成行列
            x: x + Math.cos(i * 2.4) * Math.sqrt(i) * 0.24,
            y: y + Math.sin(i * 2.4) * Math.sqrt(i) * 0.2,
            kind: "library" as const,
            size: 0,
            year: null,
            keywords: [],
        })),
    );
    const card = { title: "", title_zh: "", published: "" };
    return readChart(
        {
            clusters: ISLES.map(([hue], i) => ({
                id: String(i),
                name: "",
                summary: "",
                hue,
                keywords: [],
            })),
            nodes,
            papers: Object.fromEntries(nodes.map(({ key }) => [key, card])),
            edges: [],
            gaps: [],
        } as unknown as Parameters<typeof readChart>[0],
        true,
    );
}

export default function Shoal() {
    let canvas!: HTMLCanvasElement;
    const chart = sample();
    createEffect(() => {
        interfacePaper();
        drawSmall(chart, meaning(chart), readLook(canvas), [
            { canvas, papers: chart.papers },
        ]);
    });
    return <canvas ref={(el) => (canvas = el)} class="atlas-shoal" />;
}
