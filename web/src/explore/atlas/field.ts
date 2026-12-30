// 地形：论文越密的地方越高。每个星群各自累加密度，再减去邻居的密度，交界处另外压低一道，
// 两座岛之间因此总隔着水。高度场画在固定网格上，点移动或增减时重算。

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
/** 离交界不到这么远的一定是水，格；挤得再紧，两岸也不会挨上 */
const CHANNEL = 0.8;
/** 比站在最高处的论文还高的地方，高出的部分压到几分之一 */
const PRESS = 10;

export interface Points {
    count: number;
    x: Float32Array;
    y: Float32Array;
    /** 对地形的贡献，0 表示不在场 */
    mass: Float32Array;
    island: Uint8Array;
}

export interface Field {
    readonly cols: number;
    readonly rows: number;
    readonly cell: number;
    readonly left: number;
    readonly top: number;
    /** 岸线裁歪的幅度，1 有大湾大岬 */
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
/** 比邻岛高出多少，交界处为 0 */
const lead = new Float32Array(COLS * ROWS);

/**
 * 重算整张高度场。reach 是一篇论文撑起的陆地半径，单位为世界坐标。
 * 每座岛最上面一层纸上总有论文，所以颜色越深的地方论文越密
 */
export function raise(
    field: Field,
    points: Points,
    islands: number,
    reach: number,
): void {
    const { cols, rows, cell, left, top, height, owner } = field;
    // 一篇论文撑起的陆地越小，岸线裁得越浅，不然论文会落到水里，上层的纸会被推到岛外
    field.cut = Math.min(1, reach / 0.3);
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
    const peak = new Float32Array(islands);
    for (let at = 0; at < height.length; at++) {
        lead[at] = height[at] - rival[at];
        if (height[at] > peak[owner[at]]) peak[owner[at]] = height[at];
    }
    /** 邻格高出多少；归别的岛时算负的，跨过交界正好变号 */
    const over = (at: number, isle: number) =>
        owner[at] === isle ? lead[at] : -lead[at];
    for (let y = 1; y < rows - 1; y++)
        for (let x = 1, at = y * cols + 1; x < cols - 1; x++, at++) {
            if (!rival[at]) continue;
            const isle = owner[at];
            const steep =
                Math.hypot(
                    over(at + 1, isle) - over(at - 1, isle),
                    over(at + cols, isle) - over(at - cols, isle),
                ) / 2;
            const away = lead[at] / (steep * CHANNEL || 1);
            height[at] = Math.max(
                0,
                Math.min(
                    height[at] - rival[at] * APART,
                    LEVELS[0] * away * away,
                ),
            );
        }
    level(field, points, peak);
}

/**
 * 密度最高的地方常在几篇论文中间，那里会单独多出一层空的纸；压下去，露出有论文的一层。
 * peak 是每座岛最高有多高
 */
function level(field: Field, points: Points, peak: Float32Array): void {
    const { height, owner, cut } = field;
    /** 这座岛上，论文踩着第 k 层纸时最高踩到多高 */
    const footing = (isle: number, k: number): number => {
        let best = 0;
        for (let i = 0; i < points.count; i++) {
            if (points.island[i] !== isle || points.mass[i] <= 0.001) continue;
            const { x, y } = points;
            const [h] = splineAt(field, ...cutAt(x[i], y[i], k, cut));
            if (h > best) best = h;
        }
        return best;
    };
    const roof = Float32Array.from(peak, (top, isle) => {
        let limit = Infinity;
        for (let k = LEVELS.findLastIndex((it) => it < top); k > 0; k--) {
            const best = footing(isle, k);
            if (best >= LEVELS[k]) break;
            limit = Math.max(best, LEVELS[k - 1]);
        }
        return limit;
    });
    if (!roof.some(Number.isFinite)) return;
    for (let at = 0; at < height.length; at++) {
        const most = roof[owner[at]];
        if (height[at] > most) height[at] = most + (height[at] - most) / PRESS;
    }
}

/**
 * 某处的高度，三次 B 样条，以及归哪座岛：哪一格对这里的高度贡献最多就跟着哪一格，
 * 岸线因此不会露出格子的棱角。与着色器算得一样
 */
function splineAt(field: Field, x: number, y: number): [number, number] {
    const { cols, rows, cell, left, top, height, owner } = field;
    const u = (x - left) / cell - 0.5;
    const v = (y - top) / cell - 0.5;
    const i = Math.floor(u) - 1;
    const j = Math.floor(v) - 1;
    if (i < 0 || j < 0 || i + 3 >= cols || j + 3 >= rows) return [0, -1];
    const across = spline(u - i - 1);
    const down = spline(v - j - 1);
    let sum = 0;
    let most = 0;
    let isle = -1;
    for (let k = 0; k < 4; k++)
        for (let l = 0; l < 4; l++) {
            const at = (j + k) * cols + i + l;
            const share = down[k] * across[l] * height[at];
            sum += share;
            if (share <= most) continue;
            most = share;
            isle = owner[at];
        }
    return [sum, isle];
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
        splineAt(field, ...cutAt(x, y, layer + 1, field.cut))[0] >
            LEVELS[layer + 1]
    )
        layer++;
    return layer;
}

/** 某处是哪座岛，水面返回 -1；岸线与画面上的一致 */
export function islandAt(field: Field, x: number, y: number): number {
    const [height, isle] = splineAt(field, ...cutAt(x, y, 0, field.cut));
    return height > LEVELS[0] ? isle : -1;
}
