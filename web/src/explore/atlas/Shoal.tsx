// 还没有数据时的插画：几座没有名字的小岛，画法与真的地图相同。正在画的时候，
// 一层一层把纸放下，再收走重来；系统要求减少动态时一直是画好的样子。

import { createEffect, onCleanup } from "solid-js";
import { calmMotion } from "../../motion/spring";
import { interfacePaper } from "../../theme/preferences";
import { readChart } from "./chart";
import { createFit } from "./fit";
import { meaning } from "./lenses";
import { readLook } from "./look";
import { clamp } from "./motion";
import { LAYERS } from "./paint/tones";
import { createSmall } from "./small";

/** 一轮：放下、停住、收走各多久，秒 */
const LAY = 3;
const HOLD = 1.4;
const LIFT = 0.9;
/** 多数一点，最后一层上的点也来得及出现 */
const WHOLE = LAYERS - 1;

/** 开始后第 t 秒放下了几层纸 */
export function laidAt(t: number): number {
    const now = t % (LAY + HOLD + LIFT);
    return (
        WHOLE *
        (now < LAY + HOLD
            ? clamp(now / LAY, 0, 1)
            : 1 - (now - LAY - HOLD) / LIFT)
    );
}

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
    const blank = { title: "", title_zh: "", short: "", short_zh: "" };
    const card = { ...blank, nick: "", published: "" };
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

export default function Shoal(props: { laying?: boolean }) {
    let canvas!: HTMLCanvasElement;
    const chart = sample();
    const { papers } = chart;
    const layout = meaning(chart);
    const fit = createFit(() => canvas);
    createEffect(() => {
        interfacePaper();
        fit();
        const small = createSmall(chart, layout, readLook(canvas));
        if (!small) return;
        if (!props.laying || calmMotion()) {
            small.draw(canvas, { papers });
            small.dispose();
            return;
        }
        let request = 0;
        let began: number | undefined;
        const frame = (now: number) => {
            began ??= now;
            small.draw(canvas, { papers, laid: laidAt((now - began) / 1000) });
            request = requestAnimationFrame(frame);
        };
        request = requestAnimationFrame(frame);
        onCleanup(() => {
            cancelAnimationFrame(request);
            small.dispose();
        });
    });
    return <canvas ref={(el) => (canvas = el)} class="atlas-shoal" />;
}
