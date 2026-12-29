// 地形：论文越密的地方越高。每个星群各自累加密度，再减去邻居的密度，两座岛之间因此
// 隔着一道水；上千篇挤在一起时水道比一格还窄，两边的岸会挨上，靠颜色分辨。
// 高度场画在固定网格上，点移动或增减时重算。

import { cutAt } from "./paint/grain";

/** 世界坐标的画幅：三个镜头共用，原点在中心，y 轴向下 */
export const WORLD = { width: 2.8, height: 2 } as const;

const MARGIN = 0.5;
const CELL = 0.0105;
const COLS = Math.ceil((WORLD.width + MARGIN * 2) / CELL);
const ROWS = Math.ceil((WORLD.height + MARGIN * 2) / CELL);

/** 高度超过 LEVELS[k] 的地方铺第 k 层纸；第一级是海岸线。单独一篇论文的峰值为 1 */
export const LEVELS = [0.26, 0.82, 1.7, 2.9, 4.4, 6.2] as const;

/** 邻岛密度的扣除比例；大于 1 才留得出水道 */
const APART = 1.12;

export interface Points {
    count: number;
    x: Float32Array;
    y: Float32Array;
    /** 对地形的贡献，0 表示不在场 */
    mass: Float32Array;
    island: Uint8Array;
}

/** 论文撑起什么样的陆地 */
export interface Land {
    /** 一篇论文撑起的陆地半径，世界坐标 */
    reach: number;
    /** 岸线裁歪的幅度：1 有大湾大岬。岛小时要跟着小，不然上层的纸会被推到岛外 */
    cut: number;
}

export interface Field {
    readonly cols: number;
    readonly rows: number;
    readonly cell: number;
    readonly left: number;
    readonly top: number;
    cut: number;
    height: Float32Array;
    /** 每格归哪座岛；水面上是离得最近的那座 */
    owner: Uint8Array;
}

export const createField = (): Field => ({
    cols: COLS,
    rows: ROWS,
    cell: CELL,
    left: (-COLS * CELL) / 2,
    top: (-ROWS * CELL) / 2,
    cut: 1,
    height: new Float32Array(COLS * ROWS),
    owner: new Uint8Array(COLS * ROWS),
});

const own = new Float32Array(COLS * ROWS);
const rival = new Float32Array(COLS * ROWS);

/** 重算整张高度场 */
export function raise(
    field: Field,
    points: Points,
    islands: number,
    { reach, cut }: Land,
): void {
    const { cols, rows, cell, left, top, height, owner } = field;
    field.cut = cut;
    height.fill(0);
    rival.fill(0);
    owner.fill(0);
    const r = reach / cell;
    const inverse = 1 / (r * r);
    for (let isle = 0; isle < islands; isle++) {
        let minX = cols;
        let maxX = -1;
        let minY = rows;
        let maxY = -1;
        for (let i = 0; i < points.count; i++) {
            const mass = points.mass[i];
            if (points.island[i] !== isle || mass <= 0.001) continue;
            const cx = (points.x[i] - left) / cell - 0.5;
            const cy = (points.y[i] - top) / cell - 0.5;
            const x0 = Math.max(0, Math.ceil(cx - r));
            const x1 = Math.min(cols - 1, Math.floor(cx + r));
            const y0 = Math.max(0, Math.ceil(cy - r));
            const y1 = Math.min(rows - 1, Math.floor(cy + r));
            for (let y = y0; y <= y1; y++) {
                const dy = (y - cy) * (y - cy);
                for (let x = x0, at = y * cols + x0; x <= x1; x++, at++) {
                    const rest = 1 - ((x - cx) * (x - cx) + dy) * inverse;
                    if (rest > 0) own[at] += mass * rest * rest * rest;
                }
            }
            if (x0 < minX) minX = x0;
            if (x1 > maxX) maxX = x1;
            if (y0 < minY) minY = y0;
            if (y1 > maxY) maxY = y1;
        }
        for (let y = minY; y <= maxY; y++)
            for (let x = minX, at = y * cols + minX; x <= maxX; x++, at++) {
                const mine = own[at];
                own[at] = 0;
                if (mine > height[at]) {
                    rival[at] = height[at];
                    height[at] = mine;
                    owner[at] = isle;
                } else if (mine > rival[at]) rival[at] = mine;
            }
    }
    for (let at = 0; at < height.length; at++)
        height[at] = Math.max(0, height[at] - rival[at] * APART);
}

/** 某处的高度，三次 B 样条；与着色器算得一样 */
function splineAt(field: Field, x: number, y: number): number {
    const { cols, rows, cell, left, top, height } = field;
    const u = (x - left) / cell - 0.5;
    const v = (y - top) / cell - 0.5;
    const i = Math.floor(u) - 1;
    const j = Math.floor(v) - 1;
    if (i < 0 || j < 0 || i + 3 >= cols || j + 3 >= rows) return 0;
    const [a, b, c, d] = spline(u - i - 1);
    const down = spline(v - j - 1);
    let sum = 0;
    for (let k = 0; k < 4; k++) {
        const at = (j + k) * cols + i;
        sum +=
            down[k] *
            (a * height[at] +
                b * height[at + 1] +
                c * height[at + 2] +
                d * height[at + 3]);
    }
    return sum;
}
const spline = (f: number): [number, number, number, number] => {
    const g = 1 - f;
    return [
        (g * g * g) / 6,
        (4 - 6 * f * f + 3 * f * f * f) / 6,
        (4 - 6 * g * g + 3 * g * g * g) / 6,
        (f * f * f) / 6,
    ];
};

/** 某处踩在第几层纸上，0 是海岸那一层，水面返回 -1 */
export function layerAt(field: Field, x: number, y: number): number {
    let layer = -1;
    while (
        layer + 1 < LEVELS.length &&
        splineAt(field, ...cutAt(x, y, layer + 1, field.cut)) >
            LEVELS[layer + 1]
    )
        layer++;
    return layer;
}

/** 某处是哪座岛，水面返回 -1；岸线与画面上的一致 */
export function islandAt(field: Field, x: number, y: number): number {
    const [u, v] = cutAt(x, y, 0, field.cut);
    if (splineAt(field, u, v) <= LEVELS[0]) return -1;
    const { cols, rows, cell, left, top, owner } = field;
    const i = Math.floor((u - left) / cell);
    const j = Math.floor((v - top) / cell);
    return i < 0 || j < 0 || i >= cols || j >= rows ? -1 : owner[j * cols + i];
}
