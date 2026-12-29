// 线的几何：论文之间的弧拱多高，沿折线等距取点。

export type Point = readonly [number, number];

/** 弧线拱起的高度，占两端距离的比例；一律向上拱 */
export const bendOf = (from: number, to: number): number =>
    to > from ? 0.16 : -0.16;

/** 弧线上走到 t 处的一点；t = 0.5 是最高处，关系说明写在那里。着色器里是同一条曲线 */
export const onArc = ([ax, ay]: Point, [bx, by]: Point, t = 0.5): Point => {
    const lift = bendOf(ax, bx) * 2 * t * (1 - t);
    return [
        ax + (bx - ax) * t + (by - ay) * lift,
        ay + (by - ay) * t - (bx - ax) * lift,
    ];
};

/** 沿折线每隔 every 取一点，从起点开始 */
export function along(path: readonly Point[], every: number): Point[] {
    const out: Point[] = [path[0]];
    let left = every;
    for (let i = 1; i < path.length; i++) {
        const [ax, ay] = path[i - 1];
        const [bx, by] = path[i];
        const length = Math.hypot(bx - ax, by - ay);
        let at = left;
        for (; at < length; at += every)
            out.push([
                ax + ((bx - ax) * at) / length,
                ay + ((by - ay) * at) / length,
            ]);
        left = at - length;
    }
    return out;
}
