// 剪纸用到的路径：输入画幅坐标，输出 SVG 路径字符串。所有闭合形状绕向一致，
// 可以直接拼接成并集。

import { BLEED, type Point, type Scene } from "./scene";

const f = (v: number) => String(Math.round(v * 100) / 100);
const at = ([x, y]: Point) => `${f(x)} ${f(y)}`;

/** 铺满画幅与出血的整张纸 */
export const wholeSheet = ({ w, h }: Pick<Scene, "w" | "h">): string =>
    polygon([
        [-BLEED, -BLEED],
        [w + BLEED, -BLEED],
        [w + BLEED, h + BLEED],
        [-BLEED, h + BLEED],
    ]);

export const polygon = (points: readonly Point[]): string =>
    `M${points.map(at).join("L")}Z`;

export const circle = (x: number, y: number, r: number): string => {
    const arc = (dx: number) => `a${f(r)} ${f(r)} 0 0 1 ${f(dx)} 0`;
    return `M${at([x - r, y])}${arc(2 * r)}${arc(-2 * r)}Z`;
};

/** 歪着放的椭圆，turn 为弧度 */
export function oval([x, y]: Point, rx: number, ry: number, turn = 0): string {
    const dx = Math.cos(turn) * rx;
    const dy = Math.sin(turn) * rx;
    const arc = (sign: 1 | -1) =>
        `A${f(rx)} ${f(ry)} ${f((turn * 180) / Math.PI)} 0 1 ${at([x + dx * sign, y + dy * sign])}`;
    return `M${at([x - dx, y - dy])}${arc(1)}${arc(-1)}Z`;
}

export const rect = (x: number, y: number, w: number, h: number): string =>
    polygon([
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h],
    ]);

/** 圆头的长条；短边的一半就是圆头的半径 */
export function pill(x: number, y: number, w: number, h: number): string {
    const r = Math.min(w, h) / 2;
    const corner = (dx: number, dy: number) =>
        `a${f(r)} ${f(r)} 0 0 1 ${f(dx)} ${f(dy)}`;
    return (
        `M${at([x + r, y])}h${f(w - 2 * r)}${corner(r, r)}` +
        `v${f(h - 2 * r)}${corner(-r, r)}` +
        `h${f(2 * r - w)}${corner(-r, -r)}v${f(2 * r - h)}${corner(r, -r)}Z`
    );
}

/** 正多边形，turn 为 0 时有一个角朝上 */
export const ngon = (
    [x, y]: Point,
    r: number,
    sides: number,
    turn = 0,
): string =>
    polygon(
        Array.from({ length: sides }, (_, i): Point => {
            const angle = turn - Math.PI / 2 + (i / sides) * Math.PI * 2;
            return [x + Math.cos(angle) * r, y + Math.sin(angle) * r];
        }),
    );

/** 圆角的五角星，turn 为 0 时一个角朝上 */
export function star([x, y]: Point, r: number, turn = 0): string {
    const tips = Array.from({ length: 10 }, (_, i): Point => {
        const angle = turn - Math.PI / 2 + (i / 10) * Math.PI * 2;
        const reach = i % 2 ? r * 0.52 : r;
        return [x + Math.cos(angle) * reach, y + Math.sin(angle) * reach];
    });
    // 每个角从两边各让出一截，中间用曲线接上
    const toward = (a: Point, b: Point): Point => [
        a[0] + (b[0] - a[0]) * 0.3,
        a[1] + (b[1] - a[1]) * 0.3,
    ];
    const corners = tips.map((tip, i) => {
        const before = toward(tip, tips[(i + 9) % 10]);
        const after = toward(tip, tips[(i + 1) % 10]);
        return `${at(before)}Q${at(tip)} ${at(after)}`;
    });
    return `M${corners.join("L")}Z`;
}

const middle = (a: Point, b: Point): Point => [
    (a[0] + b[0]) / 2,
    (a[1] + b[1]) / 2,
];

/** 过各边中点的光滑闭合曲线，折点越密越贴近原形 */
export function smoothLoop(points: readonly Point[]): string {
    const n = points.length;
    if (n < 3) return "";
    let d = `M${at(middle(points[n - 1], points[0]))}`;
    for (let i = 0; i < n; i++)
        d += `Q${at(points[i])} ${at(middle(points[i], points[(i + 1) % n]))}`;
    return `${d}Z`;
}

type Curve = (t: number) => number;
type Size = Pick<Scene, "w" | "h">;

/** 一条曲线与画面某一边之间的整片纸；upright 时曲线自上而下，边在左右 */
function stretch(
    curve: Curve,
    length: number,
    edge: number,
    step: number,
    upright = false,
): string {
    const place = (t: number, v: number): Point => (upright ? [v, t] : [t, v]);
    const points: Point[] = [];
    let end = -BLEED;
    for (let t = -BLEED; t < length + BLEED + step; t += step)
        points.push(place((end = t), curve(t)));
    let d = `M${at(place(-BLEED, edge))}L${at(points[0])}`;
    for (let i = 1; i < points.length - 1; i++)
        d += `Q${at(points[i])} ${at(middle(points[i], points[i + 1]))}`;
    return `${d}L${at(points[points.length - 1])}L${at(place(end, edge))}Z`;
}

/** 横贯画面的曲线以下、以上的整片纸 */
export const below = (curve: Curve, { w, h }: Size, step = 3): string =>
    stretch(curve, w, h + BLEED, step);
export const over = (curve: Curve, { w }: Size, step = 3): string =>
    stretch(curve, w, -BLEED, step);
/** 自上而下的曲线以左、以右的整片纸 */
export const leftOf = (curve: Curve, { h }: Size, step = 3): string =>
    stretch(curve, h, -BLEED, step, true);
export const rightOf = (curve: Curve, { w, h }: Size, step = 3): string =>
    stretch(curve, h, w + BLEED, step, true);

/** 半片叶子：一边是笔直的叶脉，一边鼓出 width；side 决定鼓向哪边，angle 为弧度 */
export function halfLeaf(
    [x, y]: Point,
    length: number,
    width: number,
    angle: number,
    side: 1 | -1,
): string {
    const ax = (Math.cos(angle) * length) / 2;
    const ay = (Math.sin(angle) * length) / 2;
    // 二次曲线的最高点是控制点高度的一半
    const belly: Point = [
        x - Math.sin(angle) * width * 2 * side,
        y + Math.cos(angle) * width * 2 * side,
    ];
    return `M${at([x - ax, y - ay])}Q${at(belly)} ${at([x + ax, y + ay])}Z`;
}

/** 一整片叶子，从叶柄到叶尖，两边各鼓出 belly */
export function leaf(from: Point, to: Point, belly: number): string {
    const [mx, my] = middle(from, to);
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const size = Math.hypot(dx, dy) || 1;
    // 二次曲线的最高点是控制点高度的一半
    const by = (sign: 1 | -1): Point => [
        mx - (dy / size) * belly * 2 * sign,
        my + (dx / size) * belly * 2 * sign,
    ];
    return `M${at(from)}Q${at(by(1))} ${at(to)}Q${at(by(-1))} ${at(from)}Z`;
}

/** 两个同样大的圆相交的部分；离得太远时为空 */
export function lens(a: Point, b: Point, r: number): string {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const gap = Math.hypot(dx, dy);
    if (gap < 0.05) return circle(...a, r);
    if (gap > 1.96 * r) return "";
    const half = Math.sqrt(r * r - (gap * gap) / 4);
    const [mx, my] = middle(a, b);
    const end = (sign: 1 | -1): Point => [
        mx - (dy / gap) * half * sign,
        my + (dx / gap) * half * sign,
    ];
    const arc = `A${f(r)} ${f(r)} 0 0 0 `;
    return `M${at(end(1))}${arc}${at(end(-1))}${arc}${at(end(1))}Z`;
}

/** 莲瓣：根部收窄，七分处最宽，瓣尖收成一点 */
export function petal(
    [x, y]: Point,
    angle: number,
    inner: number,
    outer: number,
    width: number,
): string {
    const ux = Math.cos(angle);
    const uy = Math.sin(angle);
    const size = outer - inner;
    /** 沿瓣长的位置与离中线的距离，都是占比 */
    const p = (along: number, across: number): string => {
        const u = inner + size * along;
        const v = width * across;
        return at([x + ux * u - uy * v, y + uy * u + ux * v]);
    };
    return (
        `M${p(0, 0)}` +
        `C${p(0.25, -0.24)} ${p(0.4, -0.5)} ${p(0.62, -0.5)}` +
        `C${p(0.82, -0.5)} ${p(0.92, -0.2)} ${p(1, 0)}` +
        `C${p(0.92, 0.2)} ${p(0.82, 0.5)} ${p(0.62, 0.5)}` +
        `C${p(0.4, 0.5)} ${p(0.25, 0.24)} ${p(0, 0)}Z`
    );
}

/** 沿折线剪出的等宽槽，拐角保持平行；offset 让几条槽并排 */
export function channel(
    line: readonly Point[],
    width: number,
    offset = 0,
): string {
    const side = (by: number) => parallel(line, by);
    return polygon([
        ...side(offset - width / 2),
        ...side(offset + width / 2).reverse(),
    ]);
}

const area = (loop: readonly Point[]): number =>
    Math.abs(
        loop.reduce((sum, [x, y], i) => {
            const [nx, ny] = loop[(i + 1) % loop.length];
            return sum + x * ny - nx * y;
        }, 0),
    ) / 2;

/** 折线整体向法线方向平移，拐角取两段延长线的交点 */
export function parallel(line: readonly Point[], by: number): Point[] {
    const normals = line.slice(1).map((p, i) => {
        const dx = p[0] - line[i][0];
        const dy = p[1] - line[i][1];
        const size = Math.hypot(dx, dy) || 1;
        return [-dy / size, dx / size] as Point;
    });
    return line.map((p, i) => {
        const a = normals[Math.max(0, i - 1)];
        const b = normals[Math.min(normals.length - 1, i)];
        const mx = a[0] + b[0];
        const my = a[1] + b[1];
        const k = (2 * by) / (mx * mx + my * my || 1);
        return [p[0] + mx * k, p[1] + my * k];
    });
}

/** 起伏地形中高于 level 的部分，按行进方块法描出闭合等高线，配合奇偶规则填充 */
export function above(
    height: (x: number, y: number) => number,
    level: number,
    { w, h }: Pick<Scene, "w" | "h">,
    step = 2.4,
): string {
    const nx = Math.ceil((w + 2 * BLEED) / step) + 1;
    const ny = Math.ceil((h + 2 * BLEED) / step) + 1;
    const x = (i: number) => -BLEED + i * step;
    const y = (j: number) => -BLEED + j * step;
    // 最外一圈视为低处，等高线因此总能在画外闭合
    const v = (i: number, j: number) =>
        i === 0 || j === 0 || i === nx - 1 || j === ny - 1
            ? -1
            : height(x(i), y(j)) - level;
    const value: number[] = [];
    for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) value.push(v(i, j));
    const get = (i: number, j: number) => value[j * nx + i];
    const points = new Map<number, Point>();
    const links = new Map<number, number[]>();
    const cross = (a: number, b: number) => a / (a - b);
    /** 横边编号为偶数，竖边为奇数 */
    const across = (i: number, j: number) => {
        const key = 2 * (j * nx + i);
        points.set(key, [x(i + cross(get(i, j), get(i + 1, j))), y(j)]);
        return key;
    };
    const down = (i: number, j: number) => {
        const key = 2 * (j * nx + i) + 1;
        points.set(key, [x(i), y(j + cross(get(i, j), get(i, j + 1)))]);
        return key;
    };
    const link = (a: number, b: number) => {
        links.set(a, [...(links.get(a) ?? []), b]);
        links.set(b, [...(links.get(b) ?? []), a]);
    };
    for (let j = 0; j < ny - 1; j++)
        for (let i = 0; i < nx - 1; i++) {
            const corners = [
                get(i, j) >= 0,
                get(i + 1, j) >= 0,
                get(i + 1, j + 1) >= 0,
                get(i, j + 1) >= 0,
            ];
            // 依次是上、右、下、左四条边，两端一高一低才有等高线穿过
            const edges = [
                () => across(i, j),
                () => down(i + 1, j),
                () => across(i, j + 1),
                () => down(i, j),
            ].filter((_, k) => corners[k] !== corners[(k + 1) % 4]);
            const keys = edges.map((edge) => edge());
            if (keys.length === 2) link(keys[0], keys[1]);
            else if (keys.length === 4) {
                // 鞍点：两条线都绕开高处的角
                const [t, r, b, l] = keys;
                if (corners[0]) {
                    link(l, t);
                    link(r, b);
                } else {
                    link(t, r);
                    link(b, l);
                }
            }
        }
    let d = "";
    const seen = new Set<number>();
    for (const start of links.keys()) {
        if (seen.has(start)) continue;
        const loop: Point[] = [];
        let key: number | undefined = start;
        while (key !== undefined && !seen.has(key)) {
            seen.add(key);
            loop.push(points.get(key)!);
            key = links.get(key)?.find((next) => !seen.has(next));
        }
        // 刚冒头的小丘剪出来只是一粒碎屑
        if (area(loop) > 12) d += smoothLoop(loop);
    }
    return d;
}
