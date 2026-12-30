// 接着离开前看。从阅读器回来还是同一张图，回到原处就好；图重画过的话，论文从旧位置走到
// 新位置，镜头从原来的画面出发，看的人不会迷路。

import type { Camera, View } from "./camera";
import type { Chart, Paper } from "./chart";
import type { Point } from "./curve";
import type { Layout, Lens } from "./lenses";

/** 离开时的样子 */
export interface Left {
    lens: Lens;
    /** 停在全貌，回来仍是全貌 */
    home: boolean;
    view: View;
    /** 每单位世界坐标多少像素 */
    scale: number;
    /** 键为论文的键 */
    spots: ReadonlyMap<string, Point>;
}

export const leaving = (
    { papers }: Chart,
    { lens, x, y }: Layout,
    camera: Camera,
): Left => ({
    lens,
    home: camera.atHome(),
    view: { ...camera.view },
    scale: camera.scale(),
    spots: new Map(papers.map(({ key, index }) => [key, [x[index], y[index]]])),
});

/** 旧图里就有的论文，各从哪里出发 */
export function origins({ spots }: Left, chart: Chart): Map<Paper, Point> {
    const from = new Map<Paper, Point>();
    for (const [key, spot] of spots) {
        const paper = chart.paper(key);
        if (paper) from.set(paper, spot);
    }
    return from;
}

/** 走得最远的一篇走了多远 */
export const farthest = (
    from: ReadonlyMap<Paper, Point>,
    { x, y }: Layout,
): number =>
    Math.max(
        0,
        ...Array.from(from, ([{ index }, [px, py]]) =>
            Math.hypot(x[index] - px, y[index] - py),
        ),
    );

/** 看离画面中央最近的这么多篇 */
const NEARBY = 9;

/**
 * 新图里该看着哪里：画面中央那几篇大多挪了多远，镜头就跟着挪多远。只有一两篇搬家时
 * 画面不动，看得见它搬去了哪里。
 */
export function follow(
    { x, y }: View,
    from: ReadonlyMap<Paper, Point>,
    layout: Layout,
): Point {
    const near = [...from]
        .sort(
            ([, a], [, b]) =>
                Math.hypot(a[0] - x, a[1] - y) - Math.hypot(b[0] - x, b[1] - y),
        )
        .slice(0, NEARBY);
    const typical = (steps: number[]): number =>
        steps.sort((a, b) => a - b)[steps.length >> 1] ?? 0;
    return [
        x + typical(near.map(([{ index }, [px]]) => layout.x[index] - px)),
        y + typical(near.map(([{ index }, [, py]]) => layout.y[index] - py)),
    ];
}
