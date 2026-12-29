// 优化与强化学习：等高线围出的谷地，一串圆片从坡上一步步走到谷底。

import { above, circle, wholeSheet } from "../shapes";
import type { Composition, Point, Scene, Sheet } from "../scene";

export function terrain(scene: Scene): Composition {
    const { w, h, open, levels, coarse, dice } = scene;
    const roomy = open > h * 0.86;
    const size = Math.sqrt(w * open);
    const basin = (x: number, y: number, wide: number, deep: number) => ({
        x: x * w,
        y: y * open,
        rx: size * wide * dice.between(1, 1.3),
        ry: size * wide * dice.between(0.62, 0.8),
        turn: dice.between(-0.6, 0.6),
        deep,
    });
    const side = dice.pick([-1, 1]);
    const basins = [
        basin(0.5 + side * dice.between(0.08, 0.18), 0.5, 0.25, 1),
        basin(0.5 - side * dice.between(0.3, 0.38), 0.24, 0.2, 0.72),
        basin(0.5 - side * dice.between(0.12, 0.26), 0.82, 0.14, 0.42),
        basin(0.5 + side * dice.between(0.4, 0.5), 0.1, 0.12, 0.36),
    ];
    const wobble = dice.between(0, 9);
    const height = (x: number, y: number) => {
        let z = 1;
        for (const b of basins) {
            const dx = x - b.x;
            const dy = y - b.y;
            const u = (dx * Math.cos(b.turn) + dy * Math.sin(b.turn)) / b.rx;
            const v = (dy * Math.cos(b.turn) - dx * Math.sin(b.turn)) / b.ry;
            z -= b.deep * Math.exp(-(u * u + v * v) / 1.4);
        }
        z +=
            0.045 * Math.sin(x / 7.5 + wobble + Math.sin(y / 11)) +
            0.045 * Math.sin(y / 7 - wobble * 2 + x / 17);
        // 靠近文字区时地势缓缓抬高，最前一层纸在那里保持完整
        const rim = roomy ? 0 : Math.max(0, y - open + 16) / 16;
        return z + rim * rim * 0.95;
    };
    const downhill = (x: number, y: number): Point => [
        height(x + 0.5, y) - height(x - 0.5, y),
        height(x, y + 0.5) - height(x, y - 0.5),
    ];
    const stride = coarse ? 20 : 8;
    /** 从一处出发沿最陡方向走到底，每隔一段记下一步 */
    const descend = (x: number, y: number) => {
        const steps: Point[] = [];
        for (let i = 0; i < 400; i++) {
            const last = steps[steps.length - 1];
            if (!last || Math.hypot(x - last[0], y - last[1]) > stride)
                steps.push([x, y]);
            const [gx, gy] = downhill(x, y);
            const slope = Math.hypot(gx, gy);
            if (slope < 0.002) break;
            x -= (gx / slope) * 0.6;
            y -= (gy / slope) * 0.6;
        }
        return { steps, goal: [x, y] as Point };
    };
    // 围着主谷试几个起点，取走得最远又确实落到谷底的那条
    const main = basins[0];
    const path = Array.from({ length: 12 }, (_, i) => (i / 12) * Math.PI * 2)
        .map((a): Point => [
            main.x + Math.cos(a) * main.rx * 1.7,
            main.y + Math.sin(a) * main.ry * 1.7,
        ])
        .filter(([px, py]) => px > 5 && px < w - 5 && py > 5 && py < open - 8)
        .map(([px, py]) => descend(px, py))
        .reduce(
            (best, next) =>
                Math.hypot(next.goal[0] - main.x, next.goal[1] - main.y) <
                    main.ry && next.steps.length > best.steps.length
                    ? next
                    : best,
            descend(main.x, main.y),
        );
    const { steps, goal } = path;
    const [x, y] = goal;
    const lowest = height(x, y);
    const cutoff = (k: number) =>
        lowest + (0.9 - lowest) * (0.12 + (0.88 * (k - 1)) / (levels - 2));
    const levelAt = ([px, py]: Point) => {
        const z = height(px, py);
        let k = 0;
        while (k + 1 < levels && z >= cutoff(k + 1)) k++;
        return k;
    };
    const marks = steps
        .filter((p) => Math.hypot(p[0] - x, p[1] - y) > stride * 0.8)
        .map((at) => ({ at, r: coarse ? 4 : 1.7, accent: false }));
    marks.push({ at: goal, r: coarse ? 8 : 3.8, accent: true });
    const sheets: Sheet[] = [{ solid: [wholeSheet(scene)], depth: 0 }];
    for (let k = 0; k < levels; k++) {
        if (k)
            sheets.push({
                solid: [above(height, cutoff(k), scene, coarse ? 4 : 2.4)],
                rule: "evenodd",
                depth: k / (levels - 1),
            });
        for (const { at, r, accent } of marks)
            if (levelAt(at) === k)
                sheets.push({
                    solid: [circle(at[0], at[1], r)],
                    depth: accent ? 0.5 : k < levels / 2 ? 0.96 : 0.2,
                    accent,
                    rise: 0.45,
                    rests: true,
                });
    }
    return { sheets, focus: goal };
}
